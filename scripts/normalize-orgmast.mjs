import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const RAW_DIR = path.join(ROOT, "sources", "raw");
const MASTER_DIR = path.join(ROOT, "data", "master");
const OVERRIDES_DIR = path.join(ROOT, "data", "overrides");
const ID_DIR = path.join(ROOT, "data", "countries", "ID");

const ADMIN_ENTITY_TYPES = new Set([
  "AG", "AD", "ADB", "AUC", "AUM", "AUOCC", "AUOCM", "ALC", "ALM", "ALR", "ALF", "XG"
]);

const INDONESIA_UNION_IDS = new Set([13131, 13408, 1012194]);

const ENTITY_TYPE_CATALOG = {
  AG: { category: "organization", subtype: "general_conference", label: "General Conference" },
  AD: { category: "organization", subtype: "division", label: "Division" },
  ADB: { category: "organization", subtype: "division_branch", label: "Division Branch" },
  AUC: { category: "organization", subtype: "union_conference", label: "Union Conference" },
  AUM: { category: "organization", subtype: "union_mission", label: "Union Mission" },
  AUOCC: { category: "organization", subtype: "union_of_churches_conference", label: "Union of Churches Conference" },
  AUOCM: { category: "organization", subtype: "union_of_churches_mission", label: "Union of Churches Mission" },
  ALC: { category: "organization", subtype: "conference", label: "Local Conference" },
  ALM: { category: "organization", subtype: "mission", label: "Local Mission" },
  ALR: { category: "organization", subtype: "region", label: "Region" },
  ALF: { category: "organization", subtype: "field", label: "Field" },
  ESC: { category: "school", subtype: "sma", school_level: "SMA", is_boarding: 0, label: "Secondary School / Academy" },
  ESCB: { category: "school", subtype: "academy_boarding", school_level: "SMA", is_boarding: 1, label: "Boarding Secondary Academy (SLA)" },
  ESP: { category: "school", subtype: "sd", school_level: "SD", is_boarding: 0, label: "Primary / Junior School" },
  ETBC: { category: "school", subtype: "pt", school_level: "PT", is_boarding: 1, label: "Tertiary College / University" },
  ETBG: { category: "school", subtype: "pt", school_level: "PT", is_boarding: 1, label: "Graduate University" },
  ETJ: { category: "school", subtype: "pt", school_level: "PT", is_boarding: 0, label: "Junior College" },
  EM: { category: "school", subtype: "other_school", school_level: "PT", is_boarding: 0, label: "Medical / Health School" },
  MH: { category: "health", subtype: "hospital", label: "Adventist Hospital" },
  MC: { category: "health", subtype: "clinic", label: "Adventist Clinic / Dispensary" },
  MCA: { category: "health", subtype: "aviation", label: "Adventist Aviation / Medical Mission" },
  MCD: { category: "health", subtype: "dental_clinic", label: "Dental Clinic" },
  MR: { category: "health", subtype: "retirement", label: "Retirement / Care Center" },
  P: { category: "publishing", subtype: "publishing_house", label: "Publishing House" },
  OM: { category: "media", subtype: "media_center", label: "Media Center / Hope Channel" },
  OR: { category: "media", subtype: "radio", label: "Radio Station (AWR)" },
  ORR: { category: "media", subtype: "community_radio", label: "Community Radio Station" },
  ORT: { category: "media", subtype: "tv", label: "Television Station" },
  F: { category: "other", subtype: "food_industry", label: "Health Food Industry" }
};

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function normalizeText(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, " ").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeRegionMatcher(regionsFile) {
  const raw = readJson(regionsFile);
  const byProvinceAndName = new Map();
  for (const r of raw.regions) {
    const key = `${r.province.toLowerCase()}|${r.name.toLowerCase()}`;
    byProvinceAndName.set(key, r);
  }
  return (province, regencyCity) => {
    if (!province || !regencyCity) return null;
    const key = `${province.toLowerCase()}|${regencyCity.toLowerCase()}`;
    return byProvinceAndName.get(key)?.id ?? null;
  };
}

function inferSchoolLevelFromName(name, defaultLevel) {
  const upper = name.toUpperCase();
  if (upper.includes("UNIVERSITY") || upper.includes("UNIVERSITAS") || upper.includes("COLLEGE")) return "PT";
  if (upper.includes("JUNIOR HIGH") || upper.includes("SMP")) return "SMP";
  if (upper.includes("ELEMENTARY") || upper.includes("PRIMARY") || /\bSD\b/.test(upper)) return "SD";
  if (upper.includes("SMK")) return "SMK";
  return defaultLevel;
}

function main() {
  const rawCountries = readJson(path.join(RAW_DIR, "orgmast-countries.json"));
  const rawStructure = readJson(path.join(RAW_DIR, "orgmast-structure.json"));
  const rawEntities = readJson(path.join(RAW_DIR, "orgmast-entities-yb.json"));
  const idOrgOverrides = readJson(path.join(OVERRIDES_DIR, "indonesia-org-names.json")).organizations;
  const entityOverrides = readJson(path.join(OVERRIDES_DIR, "entity-overrides.json")).overrides;
  const findRegionId = normalizeRegionMatcher(path.join(MASTER_DIR, "indonesia-regions.json"));

  const nowIso = new Date().toISOString();

  // 1. Countries (trim all trailing spaces & pick active period when historical rows share CountryId!)
  let trimmedCount = 0;
  let historicalCountriesSkipped = 0;
  const bestCountryById = new Map();
  for (const c of rawCountries) {
    const cid = normalizeText(c.CountryId);
    const rawName = String(c.CountryName ?? "");
    const name = normalizeText(rawName);
    if (!cid || !name) continue;
    if (rawName !== name) trimmedCount++;

    const end = Number(c.PeriodIndexEnd ?? 0);
    const start = Number(c.PeriodIndexStart ?? 0);
    const candidate = {
      country_id: cid,
      orgmast_numeric_id: Number.isFinite(c.Id) ? c.Id : null,
      name,
      full_name: normalizeText(c.CountryFullName),
      continent_code: normalizeText(c.ContinentCode),
      currency_code: normalizeText(c.CurrencyCode),
      latitude: typeof c.Latitude === "number" ? c.Latitude : null,
      longitude: typeof c.Longitude === "number" ? c.Longitude : null,
      _end: end,
      _start: start
    };

    const existing = bestCountryById.get(cid);
    if (!existing) {
      bestCountryById.set(cid, candidate);
    } else {
      historicalCountriesSkipped++;
      if (candidate._end > existing._end || (candidate._end === existing._end && candidate._start > existing._start)) {
        bestCountryById.set(cid, candidate);
      }
    }
  }

  const countries = [...bestCountryById.values()]
    .map(({ _end, _start, ...clean }) => clean)
    .sort((a, b) => a.country_id.localeCompare(b.country_id));

  // Map OrgUnitId -> EntityGuid for administrative units
  const adminGuidByUnitId = new Map();
  const adminTypeByUnitId = new Map();
  for (const e of rawEntities) {
    if (e.VisibleState !== 1 || e.ActiveState !== 1) continue;
    if (ADMIN_ENTITY_TYPES.has(e.EntityTypeCode) && Number.isFinite(e.OrgUnitId)) {
      adminGuidByUnitId.set(e.OrgUnitId, e.EntityGuid);
      adminTypeByUnitId.set(e.OrgUnitId, e.EntityTypeCode);
    }
  }

  // 2. Organizations (992 units from OrgMast structure)
  const structureById = new Map();
  const periodId = rawStructure[0]?.PeriodId ?? null;
  const organizations = rawStructure
    .map((s) => {
      const override = idOrgOverrides[String(s.StructureId)] ?? {};
      const inferredType =
        adminTypeByUnitId.get(s.StructureId) ??
        (s.StructureLevel === 0 ? "GC" : s.StructureLevel === 1 ? "AD" : s.StructureLevel === 2 ? "AUM" : "ALM");
      const org = {
        org_id: `org:${s.StructureId}`,
        structure_id: s.StructureId,
        parent_structure_id: s.ParentStructureId ?? null,
        level: s.StructureLevel,
        orgmast_code: normalizeText(s.Code),
        display_abbrev: override.display_abbrev ?? normalizeText(s.DisplayAbbrev) ?? normalizeText(s.Code),
        name: normalizeText(s.StructureName),
        name_id: override.name_id ?? null,
        structure_type: inferredType,
        tree_path: normalizeText(s.TreePath),
        code_path: normalizeText(s.CodePath),
        country_located: normalizeText(s.CountryLocated),
        territory_ids: Array.isArray(s.TerritoryIds) ? s.TerritoryIds.map((t) => normalizeText(t)).filter(Boolean) : [],
        period_start: Number(s.PeriodIndexStart ?? 0),
        period_end: Number(s.PeriodIndexEnd ?? 999999),
        is_attached: s.IsAttached ? 1 : 0,
        is_active: 1,
        entity_guid: adminGuidByUnitId.get(s.StructureId) ?? null,
        website_url: null
      };
      structureById.set(org.structure_id, org);
      return org;
    })
    .sort((a, b) => a.level - b.level || a.structure_id - b.structure_id);

  // 3. Indonesia Yearbook non-administrative institutions (schools, hospitals, clinics, aviation, media, publishing)
  let hiddenFiltered = 0;
  let indonesiaAdminSkipped = 0;
  const indonesiaInstitutions = [];

  for (const e of rawEntities) {
    if (e.VisibleState !== 1) {
      hiddenFiltered++;
      continue;
    }
    if (e.ActiveState !== 1) continue;

    const treePath = String(e.OrgUnitTreePath ?? "");
    const isIndonesia = [...INDONESIA_UNION_IDS].some((uid) => treePath.includes(`|${uid}|`));
    if (!isIndonesia) continue;

    if (ADMIN_ENTITY_TYPES.has(e.EntityTypeCode)) {
      indonesiaAdminSkipped++;
      continue;
    }

    const typeMeta = ENTITY_TYPE_CATALOG[e.EntityTypeCode] ?? {
      category: "other",
      subtype: "institution",
      label: e.EntityTypeCode ?? "Unknown"
    };
    const override = entityOverrides[e.EntityGuid] ?? {};
    const officialName = normalizeText(e.EntityName);
    const displayName = override.name ?? officialName;
    const parentStructureId = override.parent_structure_id ?? e.OrgUnitId;
    const parentOrg = structureById.get(parentStructureId);

    // Derive union & division from parent org tree_path
    const ancestors = (parentOrg?.tree_path ?? treePath)
      .split("|")
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n) && n > 0);
    const divisionStructureId = ancestors[1] ?? 13370;
    const unionStructureId = override.union_structure_id ?? ancestors[2] ?? null;

    const schoolLevel =
      typeMeta.category === "school"
        ? inferSchoolLevelFromName(officialName, typeMeta.school_level ?? "SMA")
        : null;
    const province = override.province ?? null;
    const regencyCity = override.regency_city ?? null;
    const regionId = findRegionId(province, regencyCity);

    const aliases = [...(override.aliases ?? [])];
    if (displayName !== officialName) {
      aliases.push({ alias_name: officialName, alias_type: "official_en" });
    }

    indonesiaInstitutions.push({
      entity_id: `yb:${e.EntityGuid}`,
      entity_category: typeMeta.category,
      entity_subtype: typeMeta.subtype,
      orgmast_type_code: normalizeText(e.EntityTypeCode),
      name: displayName,
      name_official: officialName,
      parent_org_id: `org:${parentStructureId}`,
      union_org_id: unionStructureId ? `org:${unionStructureId}` : null,
      division_org_id: divisionStructureId ? `org:${divisionStructureId}` : null,
      country_id: "ID",
      region_id: regionId,
      province,
      regency_city: regencyCity,
      district_kecamatan: override.district_kecamatan ?? null,
      locality_village: override.locality_village ?? null,
      street_address: null,
      postal_code: null,
      latitude: null,
      longitude: null,
      coord_precision: "none",
      npsn: null,
      school_level: schoolLevel,
      is_boarding: typeMeta.is_boarding ?? 0,
      accreditation: null,
      service_schedules_json: null,
      phone_public: null,
      website_url: null,
      directory_url: null,
      picture_url: null,
      verification_status: "official",
      primary_source: "orgmast",
      freshness_confirmed_count: 0,
      last_verified_at: nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: [
        { source_system: "orgmast_guid", external_id: e.EntityGuid },
        ...(normalizeText(e.OrgMastCode)
          ? [{ source_system: "orgmast_code", external_id: normalizeText(e.OrgMastCode) }]
          : [])
      ],
      aliases,
      sources: [
        {
          source_name: "GC ASTR OrgMast Yearbook Export",
          source_url: "https://myreport.adventist.info/OrgMast/DataExports",
          retrieved_at: nowIso,
          license_note: "Official Seventh-day Adventist organizational Yearbook reference."
        }
      ]
    });
  }

  indonesiaInstitutions.sort((a, b) => a.entity_category.localeCompare(b.entity_category) || a.name.localeCompare(b.name));

  writeJson(path.join(MASTER_DIR, "countries.json"), {
    source: "orgmast",
    generated_at: nowIso,
    count: countries.length,
    trimmed_names_fixed: trimmedCount,
    countries
  });

  writeJson(path.join(MASTER_DIR, "organizations.json"), {
    source: "orgmast",
    period_id: periodId,
    generated_at: nowIso,
    count: organizations.length,
    organizations
  });

  writeJson(path.join(MASTER_DIR, "entity-types.json"), {
    generated_at: nowIso,
    types: ENTITY_TYPE_CATALOG
  });

  writeJson(path.join(ID_DIR, "yearbook-institutions.json"), {
    source: "orgmast_yearbook",
    period_id: periodId,
    generated_at: nowIso,
    count: indonesiaInstitutions.length,
    entities: indonesiaInstitutions
  });

  const byCat = {};
  for (const inst of indonesiaInstitutions) {
    byCat[inst.entity_category] = (byCat[inst.entity_category] ?? 0) + 1;
  }

  console.log("=== OrgMast Normalization Complete ===");
  console.log(`Countries: ${countries.length} (trimmed ${trimmedCount} names)`);
  console.log(`Organizations: ${organizations.length} (PeriodId: ${periodId})`);
  console.log(`Global VisibleState!=1 filtered out: ${hiddenFiltered}`);
  console.log(`Indonesia admin units matched to organizations: ${indonesiaAdminSkipped}`);
  console.log(`Indonesia institutions normalized: ${indonesiaInstitutions.length}`, byCat);
}

main();
