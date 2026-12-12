import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { formatIndonesianCongregationName } from "./lib/congregation-name-formatter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SCHEMA_PATH = path.join(ROOT, "schema", "church-directory.v1.sql");
const MASTER_DIR = path.join(ROOT, "data", "master");
const ID_DIR = path.join(ROOT, "data", "countries", "ID");
const DIST_DIR = path.join(ROOT, "dist");
const PUBLIC_DIR = path.join(ROOT, "public");

const INDONESIA_UNION_IDS = new Set([13131, 13408, 1012194]);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function normalizeSchoolTokens(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\b(gmahk|jemaat|gereja|masehi|advent|hari|ketujuh|seventh-day|adventist|church|school|academy|sekolah|swasta|perguruan|sma|smas|smp|smps|sd|sds|tk|smk|smks|paud|yayasan|pendidikan|ypa|junior|high|elementary|primary|1|i)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

// Generic city/region single-word tokens must not greedily absorb distinct named branch schools
// (e.g. "Bandung Academy" must NOT absorb "SMAS ADVENT CIMINDI BANDUNG" when "Cimindi Adventist Academy" exists).
const GENERIC_CITY_TOKENS = new Set([
  "bandung", "jakarta", "medan", "manado", "surabaya", "malang", "semarang", "bogor", "bekasi", "sorong", "papua"
]);

function scoreYearbookDapodikMatch(yb, dapodikSchool) {
  if (yb.npsn) return 0;
  // Exact NPSN override wins immediately
  if (yb.expected_npsn && dapodikSchool.npsn && String(yb.expected_npsn) === String(dapodikSchool.npsn)) {
    return 1000;
  }
  // School level compatibility check
  if (dapodikSchool.school_level && yb.school_level && yb.school_level !== dapodikSchool.school_level) {
    return 0;
  }
  // If both know their province, require same province!
  if (yb.province && dapodikSchool.province && yb.province.toLowerCase() !== dapodikSchool.province.toLowerCase()) {
    return 0;
  }

  const yTokens = normalizeSchoolTokens(yb.name);
  const sTokens = normalizeSchoolTokens(dapodikSchool.name);
  if (yTokens.length === 0 || sTokens.length === 0) return 0;

  const yKey = yTokens.join(" ");
  const sKey = sTokens.join(" ");
  if (yKey === sKey) return 200; // Exact normalized name match

  // If Dapodik has extra distinguishing tokens (e.g. "cimindi bandung") and Yearbook only has a generic city ("bandung"),
  // disallow greedy merge!
  if (yTokens.length === 1 && GENERIC_CITY_TOKENS.has(yTokens[0]) && sTokens.length > 1) {
    return 0;
  }

  // Require all Yearbook tokens to appear in Dapodik tokens (or vice versa) with >= 1 non-generic token
  const ySet = new Set(yTokens);
  const sSet = new Set(sTokens);
  const allYInS = yTokens.every((t) => sSet.has(t));
  const allSInY = sTokens.every((t) => ySet.has(t));
  if (allYInS || allSInY) {
    const sharedSpecific = yTokens.filter((t) => sSet.has(t) && !GENERIC_CITY_TOKENS.has(t));
    if (sharedSpecific.length >= 1) {
      return 100 + sharedSpecific.length * 10 - Math.abs(yTokens.length - sTokens.length);
    }
  }
  return 0;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function gzipDeterministic(srcPath, destPath) {
  const raw = fs.readFileSync(srcPath);
  const compressed = zlib.gzipSync(raw, { level: 9 });
  fs.writeFileSync(destPath, compressed);
}

function resolveRegionMatcher() {
  const regions = readJson(path.join(MASTER_DIR, "indonesia-regions.json")).regions;
  const exactMap = new Map();
  for (const r of regions) {
    exactMap.set(`${r.province.toLowerCase()}|${r.name.toLowerCase()}`, r);
  }
  return {
    byName(province, regencyCity) {
      if (!province || !regencyCity) return null;
      return exactMap.get(`${province.toLowerCase()}|${regencyCity.toLowerCase()}`) ?? null;
    },
    nearest(lat, lng) {
      if (typeof lat !== "number" || typeof lng !== "number") return null;
      let best = null;
      let bestDist = Infinity;
      for (const r of regions) {
        const d = haversineMeters(lat, lng, r.latitude, r.longitude);
        if (d < bestDist) {
          bestDist = d;
          best = r;
        }
      }
      return bestDist <= 150_000 ? best : null;
    }
  };
}

function resolveOrgAncestors(parentStructureId, orgByStructureId) {
  const org = orgByStructureId.get(parentStructureId);
  if (!org) {
    throw new Error(`Unknown parent_structure_id: ${parentStructureId}`);
  }
  const ids = org.tree_path
    .split("|")
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n > 0);
  return {
    parentOrgId: org.org_id,
    divisionOrgId: ids[1] ? `org:${ids[1]}` : "org:13370",
    unionOrgId: ids[2] ? `org:${ids[2]}` : (INDONESIA_UNION_IDS.has(parentStructureId) ? org.org_id : null),
    parentOrgName: org.name_id ?? org.name
  };
}

function buildSearchableText(entity, orgName, aliases) {
  return [
    entity.name,
    entity.name_official,
    ...aliases.map((a) => a.alias_name),
    entity.locality_village,
    entity.district_kecamatan,
    entity.regency_city,
    entity.province,
    entity.npsn,
    entity.school_level,
    orgName
  ]
    .filter(Boolean)
    .join(" ");
}

function insertDataset(dbPath, { countries, organizations, entities, redirects, metadata }) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  const db = new DatabaseSync(dbPath);
  db.exec(schemaSql);

  const insertMeta = db.prepare("INSERT INTO dataset_metadata(key, value) VALUES (?, ?)");
  const insertCountry = db.prepare(`
    INSERT INTO countries(country_id, orgmast_numeric_id, name, full_name, continent_code, currency_code, latitude, longitude)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertOrg = db.prepare(`
    INSERT INTO organizations(
      org_id, structure_id, parent_structure_id, level, orgmast_code, display_abbrev,
      name, name_id, structure_type, tree_path, code_path, country_located,
      territory_ids_json, period_start, period_end, is_attached, is_active, entity_guid, website_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertEntity = db.prepare(`
    INSERT INTO entities(
      entity_id, entity_category, entity_subtype, orgmast_type_code, name, name_official,
      parent_org_id, union_org_id, division_org_id, country_id, region_id,
      province, regency_city, district_kecamatan, locality_village, street_address, postal_code,
      latitude, longitude, coord_precision, shared_coord_count, npsn, school_level, is_boarding, accreditation,
      service_schedules_json, phone_public, website_url, directory_url, picture_url,
      published_membership_count, membership_period, building_osm_id,
      verification_status, primary_source, freshness_confirmed_count, last_verified_at, is_active, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertExtId = db.prepare(
    "INSERT OR IGNORE INTO entity_external_ids(entity_id, source_system, external_id) VALUES (?, ?, ?)"
  );
  const insertAlias = db.prepare(
    "INSERT INTO entity_aliases(entity_id, alias_name, alias_type) VALUES (?, ?, ?)"
  );
  const insertSource = db.prepare(
    "INSERT INTO entity_sources(entity_id, source_name, source_url, retrieved_at, license_note) VALUES (?, ?, ?, ?, ?)"
  );
  const insertRedirect = db.prepare(
    "INSERT INTO entity_redirects(old_entity_id, new_entity_id, reason, redirected_at) VALUES (?, ?, ?, ?)"
  );
  const insertFts = db.prepare(
    "INSERT INTO directory_fts(entity_id, entity_category, country_id, searchable_text) VALUES (?, ?, ?, ?)"
  );

  const orgByOrgId = new Map(organizations.map((o) => [o.org_id, o]));
  const orgSearchTextForEntity = (e) => {
    const parts = [];
    const parent = orgByOrgId.get(e.parent_org_id);
    if (parent) {
      parts.push(parent.name_id, parent.display_abbrev, parent.name, parent.orgmast_code);
    }
    if (e.union_org_id && e.union_org_id !== e.parent_org_id) {
      const union = orgByOrgId.get(e.union_org_id);
      if (union) {
        parts.push(union.name_id, union.display_abbrev, union.name, union.orgmast_code);
      }
    }
    return parts.filter(Boolean).join(" ");
  };

  db.exec("BEGIN");
  try {
    for (const [k, v] of Object.entries(metadata)) {
      insertMeta.run(k, String(v));
    }
    for (const c of countries) {
      insertCountry.run(
        c.country_id, c.orgmast_numeric_id, c.name, c.full_name,
        c.continent_code, c.currency_code, c.latitude, c.longitude
      );
    }
    for (const o of organizations) {
      insertOrg.run(
        o.org_id, o.structure_id, o.parent_structure_id, o.level, o.orgmast_code, o.display_abbrev,
        o.name, o.name_id, o.structure_type, o.tree_path, o.code_path, o.country_located,
        JSON.stringify(o.territory_ids ?? []), o.period_start, o.period_end,
        o.is_attached, o.is_active, o.entity_guid, o.website_url
      );
    }
    for (const e of entities) {
      insertEntity.run(
        e.entity_id, e.entity_category, e.entity_subtype, e.orgmast_type_code ?? null,
        e.name, e.name_official ?? null, e.parent_org_id, e.union_org_id ?? null,
        e.division_org_id ?? null, e.country_id, e.region_id ?? null,
        e.province ?? null, e.regency_city ?? null, e.district_kecamatan ?? null,
        e.locality_village ?? null, e.street_address ?? null, e.postal_code ?? null,
        e.latitude ?? null, e.longitude ?? null, e.coord_precision ?? "none",
        e.shared_coord_count ?? (typeof e.latitude === "number" ? 1 : 0),
        e.npsn ?? null, e.school_level ?? null, e.is_boarding ?? 0, e.accreditation ?? null,
        e.service_schedules_json ?? null, e.phone_public ?? null, e.website_url ?? null,
        e.directory_url ?? null, e.picture_url ?? null,
        e.published_membership_count ?? null, e.membership_period ?? null, e.building_osm_id ?? null,
        e.verification_status, e.primary_source, e.freshness_confirmed_count ?? 0,
        e.last_verified_at ?? null, e.is_active ?? 1, e.updated_at
      );
      for (const ext of e.external_ids ?? []) {
        insertExtId.run(e.entity_id, ext.source_system, ext.external_id);
      }
      for (const al of e.aliases ?? []) {
        insertAlias.run(e.entity_id, al.alias_name, al.alias_type ?? "local");
      }
      for (const src of e.sources ?? []) {
        insertSource.run(e.entity_id, src.source_name, src.source_url ?? null, src.retrieved_at, src.license_note ?? null);
      }
      const searchable = buildSearchableText(e, orgSearchTextForEntity(e), e.aliases ?? []);
      insertFts.run(e.entity_id, e.entity_category, e.country_id, searchable);
    }
    for (const r of redirects) {
      insertRedirect.run(r.old_entity_id, r.new_entity_id, r.reason, r.redirected_at);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  db.exec("VACUUM");
  db.close();
}

function main() {
  const args = process.argv.slice(2);
  const versionIdx = args.indexOf("--version");
  const nowIso = new Date().toISOString();
  const rawVersion =
    (versionIdx !== -1 && args[versionIdx + 1] ? args[versionIdx + 1] : null) ??
    process.env.DATASET_VERSION ??
    nowIso.slice(0, 10).replace(/-/g, ".");
  const datasetVersion = String(rawVersion).replace(/^directory-/, "").trim();

  const countriesDoc = readJson(path.join(MASTER_DIR, "countries.json"));
  const orgsDoc = readJson(path.join(MASTER_DIR, "organizations.json"));
  const yearbookDoc = readJson(path.join(ID_DIR, "yearbook-institutions.json"));
  const ybEnrichPath = path.join(ID_DIR, "yearbook-enrichment.json");
  const ybEnrichMap = fs.existsSync(ybEnrichPath) ? (readJson(ybEnrichPath).enrichments ?? {}) : {};
  const extraSchoolsPath = path.join(ID_DIR, "directory-extra-schools.json");
  const extraSchoolsList = fs.existsSync(extraSchoolsPath) ? (readJson(extraSchoolsPath).schools ?? []) : [];
  const extraInstPath = path.join(ID_DIR, "directory-extra-institutions.json");
  const extraInstList = fs.existsSync(extraInstPath) ? (readJson(extraInstPath).institutions ?? []) : [];
  const orgEnrichPath = path.join(ID_DIR, "organization-enrichment.json");
  const orgEnrichList = fs.existsSync(orgEnrichPath) ? (readJson(orgEnrichPath).organizations ?? []) : [];
  const dapodikDoc = readJson(path.join(ID_DIR, "dapodik-schools.json"));
  const directoryDocPath = path.join(ID_DIR, "adventist-directory-congregations.json");
  const directoryDoc = fs.existsSync(directoryDocPath) ? readJson(directoryDocPath) : { congregations: [] };
  const osmDoc = readJson(path.join(ID_DIR, "osm-churches.json"));
  const curatedDoc = readJson(path.join(ID_DIR, "curated-churches.json"));
  const redirectsDoc = readJson(path.join(ID_DIR, "redirects.json"));

  const orgEnrichBySid = new Map(orgEnrichList.map((o) => [o.structure_id, o]));
  // Merge organization website enrichments from international country folders (MY, TL, etc.)
  const countriesRoot = path.join(ROOT, "data", "countries");
  const intlCountryCodes = fs
    .readdirSync(countriesRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== "ID" && fs.existsSync(path.join(countriesRoot, d.name, "directory-entities.json")))
    .map((d) => d.name)
    .sort();
  for (const cc of intlCountryCodes) {
    const p = path.join(countriesRoot, cc, "organization-enrichment.json");
    if (fs.existsSync(p)) {
      for (const o of readJson(p).organizations ?? []) {
        if (!orgEnrichBySid.has(o.structure_id)) orgEnrichBySid.set(o.structure_id, o);
      }
    }
  }
  const enrichedOrganizations = orgsDoc.organizations.map((o) => {
    const enr = orgEnrichBySid.get(o.structure_id);
    if (!enr) return o;
    return {
      ...o,
      website_url: enr.website_url ?? o.website_url
    };
  });

  const orgByStructureId = new Map(enrichedOrganizations.map((o) => [o.structure_id, o]));
  const regionMatcher = resolveRegionMatcher();

  const mergedEntities = [];
  const entityById = new Map();

  // Layer 1A: OrgMast Yearbook Indonesia institutions (+ Adventist Directory official enrichment)
  for (const inst of yearbookDoc.entities) {
    const clone = structuredClone(inst);
    const enr = ybEnrichMap[clone.entity_id];
    if (enr) {
      clone.directory_url = enr.directory_url ?? clone.directory_url;
      clone.website_url = enr.website_url ?? clone.website_url;
      clone.phone_public = enr.phone_public ?? clone.phone_public;
      clone.street_address = enr.street_address ?? clone.street_address;
      clone.postal_code = enr.postal_code ?? clone.postal_code;
      clone.locality_village = enr.locality_village ?? clone.locality_village;
      clone.region_id = clone.region_id ?? enr.region_id;
      clone.province = clone.province ?? enr.province;
      clone.regency_city = clone.regency_city ?? enr.regency_city;
      clone.last_verified_at = enr.last_verified_at ?? clone.last_verified_at;
      if (clone.latitude === null && typeof enr.latitude === "number" && typeof enr.longitude === "number") {
        clone.latitude = enr.latitude;
        clone.longitude = enr.longitude;
        clone.coord_precision = enr.coord_precision ?? "directory_single";
        clone.shared_coord_count = enr.shared_coord_count ?? 1;
      }
      if (enr.adventist_directory_id) {
        clone.external_ids.push({ source_system: "adventist_directory_id", external_id: enr.adventist_directory_id });
      }
      clone.sources.push({
        source_name: "Adventist Organizational Directory (GC ASTR)",
        source_url: enr.directory_url ?? "https://www.adventistdirectory.org/",
        retrieved_at: enr.last_verified_at ?? nowIso,
        license_note: "Official Seventh-day Adventist Organizational Directory enrichment."
      });
    }
    mergedEntities.push(clone);
    entityById.set(clone.entity_id, clone);
  }

  // Layer 1B: Extra Directory schools not listed in Yearbook (e.g. Tincep ATEUSD)
  for (const es of extraSchoolsList) {
    const entityId = `adir:${es.directory_entity_id}`;
    if (entityById.has(entityId)) continue;
    const ancestors = resolveOrgAncestors(es.parent_structure_id, orgByStructureId);
    const schoolRec = {
      entity_id: entityId,
      entity_category: "school",
      entity_subtype: es.entity_subtype ?? "sd",
      orgmast_type_code: "ESP",
      name: es.name,
      name_official: es.name,
      parent_org_id: ancestors.parentOrgId,
      union_org_id: ancestors.unionOrgId,
      division_org_id: ancestors.divisionOrgId,
      country_id: "ID",
      region_id: es.region_id ?? null,
      province: es.province ?? null,
      regency_city: es.regency_city ?? null,
      district_kecamatan: null,
      locality_village: es.locality_village ?? null,
      street_address: es.street_address ?? null,
      postal_code: es.postal_code ?? null,
      latitude: es.latitude ?? null,
      longitude: es.longitude ?? null,
      coord_precision: es.coord_precision ?? "none",
      shared_coord_count: es.shared_coord_count ?? (typeof es.latitude === "number" ? 1 : 0),
      npsn: null,
      school_level: es.school_level ?? "SD",
      is_boarding: es.is_boarding ?? 0,
      accreditation: null,
      service_schedules_json: null,
      phone_public: null,
      website_url: es.website_url ?? null,
      directory_url: es.directory_url ?? null,
      picture_url: null,
      published_membership_count: null,
      membership_period: null,
      building_osm_id: null,
      verification_status: "official",
      primary_source: "adventist_directory",
      freshness_confirmed_count: 0,
      last_verified_at: es.last_verified_at ?? nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: [
        { source_system: "adventist_directory_id", external_id: es.directory_entity_id },
        ...(es.orgmast_code ? [{ source_system: "orgmast_code", external_id: es.orgmast_code }] : [])
      ],
      aliases: [],
      sources: [
        {
          source_name: "Adventist Organizational Directory (GC ASTR)",
          source_url: es.directory_url ?? "https://www.adventistdirectory.org/",
          retrieved_at: es.last_verified_at ?? nowIso,
          license_note: "Official Seventh-day Adventist Organizational Directory reference."
        }
      ]
    };
    mergedEntities.push(schoolRec);
    entityById.set(entityId, schoolRec);
  }

  // Layer 1C: Extra Directory non-school institutions not listed in Yearbook (e.g. English Language School)
  for (const ei of extraInstList) {
    const entityId = `adir:${ei.directory_entity_id}`;
    if (entityById.has(entityId)) continue;
    const ancestors = resolveOrgAncestors(ei.parent_structure_id, orgByStructureId);
    const instRec = {
      entity_id: entityId,
      entity_category: ei.entity_category ?? "other",
      entity_subtype: ei.entity_subtype ?? "institution",
      orgmast_type_code: null,
      name: ei.name,
      name_official: ei.name,
      parent_org_id: ancestors.parentOrgId,
      union_org_id: ancestors.unionOrgId,
      division_org_id: ancestors.divisionOrgId,
      country_id: "ID",
      region_id: ei.region_id ?? null,
      province: ei.province ?? null,
      regency_city: ei.regency_city ?? null,
      district_kecamatan: null,
      locality_village: ei.locality_village ?? null,
      street_address: ei.street_address ?? null,
      postal_code: ei.postal_code ?? null,
      latitude: ei.latitude ?? null,
      longitude: ei.longitude ?? null,
      coord_precision: ei.coord_precision ?? "none",
      shared_coord_count: ei.shared_coord_count ?? (typeof ei.latitude === "number" ? 1 : 0),
      npsn: null,
      school_level: null,
      is_boarding: 0,
      accreditation: null,
      service_schedules_json: null,
      phone_public: ei.phone_public ?? null,
      website_url: ei.website_url ?? null,
      directory_url: ei.directory_url ?? null,
      picture_url: null,
      published_membership_count: null,
      membership_period: null,
      building_osm_id: null,
      verification_status: "official",
      primary_source: "adventist_directory",
      freshness_confirmed_count: 0,
      last_verified_at: ei.last_verified_at ?? nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: [
        { source_system: "adventist_directory_id", external_id: ei.directory_entity_id },
        ...(ei.orgmast_code ? [{ source_system: "orgmast_code", external_id: ei.orgmast_code }] : [])
      ],
      aliases: [],
      sources: [
        {
          source_name: "Adventist Organizational Directory (GC ASTR)",
          source_url: ei.directory_url ?? "https://www.adventistdirectory.org/",
          retrieved_at: ei.last_verified_at ?? nowIso,
          license_note: "Official Seventh-day Adventist Organizational Directory reference."
        }
      ]
    };
    mergedEntities.push(instRec);
    entityById.set(entityId, instRec);
  }

  // Layer 2: Kemendikdasmen Dapodik schools (2-pass best-score reconciliation against Yearbook schools)
  const yearbookSchools = mergedEntities.filter((e) => e.entity_category === "school");
  let dapodikMergedCount = 0;
  let dapodikAddedCount = 0;

  // Score all candidate pairs so more specific matches (e.g. Cimindi -> Cimindi) always win over generic ones
  const dapodikRows = dapodikDoc.schools ?? [];
  const candidatePairs = [];
  for (let i = 0; i < dapodikRows.length; i++) {
    for (let j = 0; j < yearbookSchools.length; j++) {
      const score = scoreYearbookDapodikMatch(yearbookSchools[j], dapodikRows[i]);
      if (score > 0) candidatePairs.push({ i, j, score });
    }
  }
  candidatePairs.sort((a, b) => b.score - a.score);
  const matchedDapodikToYb = new Map();
  const usedYbIndices = new Set();
  for (const pair of candidatePairs) {
    if (matchedDapodikToYb.has(pair.i) || usedYbIndices.has(pair.j)) continue;
    matchedDapodikToYb.set(pair.i, pair.j);
    usedYbIndices.add(pair.j);
  }

  for (let i = 0; i < dapodikRows.length; i++) {
    const s = dapodikRows[i];
    const region =
      (s.region_id ? { id: s.region_id, province: s.province, name: s.regency_city } : null) ??
      regionMatcher.byName(s.province, s.regency_city) ??
      regionMatcher.nearest(s.latitude, s.longitude);

    const matchedYbIndex = matchedDapodikToYb.get(i);
    const matchedYb = matchedYbIndex !== undefined ? yearbookSchools[matchedYbIndex] : null;

    if (matchedYb) {
      matchedYb.npsn = s.npsn ?? matchedYb.npsn;
      matchedYb.accreditation = s.accreditation ?? matchedYb.accreditation;
      matchedYb.province = matchedYb.province ?? s.province ?? region?.province ?? null;
      matchedYb.regency_city = matchedYb.regency_city ?? s.regency_city ?? region?.name ?? null;
      matchedYb.district_kecamatan = matchedYb.district_kecamatan ?? s.district_kecamatan ?? null;
      matchedYb.street_address = matchedYb.street_address ?? s.street_address ?? null;
      matchedYb.region_id = matchedYb.region_id ?? region?.id ?? null;
      // Upgrade parent_org_id from Union level (level 2) to exact Conference/Mission (level 3) when known
      const currentParentOrg = orgByStructureId.get(Number(String(matchedYb.parent_org_id).replace("org:", "")));
      if (currentParentOrg && currentParentOrg.level === 2 && s.parent_structure_id) {
        const fieldOrg = orgByStructureId.get(s.parent_structure_id);
        if (fieldOrg && fieldOrg.level === 3) {
          const upgraded = resolveOrgAncestors(s.parent_structure_id, orgByStructureId);
          matchedYb.parent_org_id = upgraded.parentOrgId;
          matchedYb.union_org_id = upgraded.unionOrgId;
        }
      }
      if (matchedYb.latitude === null && typeof s.latitude === "number" && typeof s.longitude === "number") {
        matchedYb.latitude = s.latitude;
        matchedYb.longitude = s.longitude;
        matchedYb.coord_precision = s.coord_precision ?? "street";
      }
      if (s.npsn) {
        matchedYb.external_ids.push({ source_system: "dapodik_npsn", external_id: String(s.npsn) });
      }
      if (s.name && s.name !== matchedYb.name) {
        matchedYb.aliases.push({ alias_name: s.name, alias_type: "dapodik_name" });
      }
      matchedYb.sources.push({
        source_name: "Kemendikdasmen Dapodik",
        source_url: s.source_url ?? "https://dapo.kemendikdasmen.go.id/",
        retrieved_at: dapodikDoc.retrieved_at ?? nowIso,
        license_note: dapodikDoc.license_note
      });
      dapodikMergedCount++;
      continue;
    }

    const ancestors = resolveOrgAncestors(s.parent_structure_id ?? 13131, orgByStructureId);
    const entityId = s.npsn ? `dapodik:${s.npsn}` : `ent:id:school:${crypto.randomUUID().slice(0, 8)}`;
    if (entityById.has(entityId)) continue;

    const schoolEntity = {
      entity_id: entityId,
      entity_category: "school",
      entity_subtype: String(s.school_level ?? "sd").toLowerCase(),
      orgmast_type_code: null,
      name: s.name,
      name_official: s.name,
      parent_org_id: ancestors.parentOrgId,
      union_org_id: ancestors.unionOrgId,
      division_org_id: ancestors.divisionOrgId,
      country_id: "ID",
      region_id: region?.id ?? null,
      province: s.province ?? region?.province ?? null,
      regency_city: s.regency_city ?? region?.name ?? null,
      district_kecamatan: s.district_kecamatan ?? null,
      locality_village: s.locality_village ?? null,
      street_address: s.street_address ?? null,
      postal_code: s.postal_code ?? null,
      latitude: typeof s.latitude === "number" ? s.latitude : null,
      longitude: typeof s.longitude === "number" ? s.longitude : null,
      coord_precision: typeof s.latitude === "number" ? (s.coord_precision ?? "street") : "none",
      npsn: s.npsn ? String(s.npsn) : null,
      school_level: s.school_level ?? null,
      is_boarding: s.is_boarding ? 1 : 0,
      accreditation: s.accreditation ?? null,
      service_schedules_json: null,
      phone_public: null,
      website_url: s.website_url ?? null,
      directory_url: null,
      picture_url: null,
      verification_status: "dapodik",
      primary_source: "dapodik",
      freshness_confirmed_count: 0,
      last_verified_at: dapodikDoc.retrieved_at ?? nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: s.npsn ? [{ source_system: "dapodik_npsn", external_id: String(s.npsn) }] : [],
      aliases: s.aliases ?? [],
      sources: [
        {
          source_name: "Kemendikdasmen Dapodik",
          source_url: s.source_url ?? "https://dapo.kemendikdasmen.go.id/",
          retrieved_at: dapodikDoc.retrieved_at ?? nowIso,
          license_note: dapodikDoc.license_note
        }
      ]
    };
    mergedEntities.push(schoolEntity);
    entityById.set(entityId, schoolEntity);
    dapodikAddedCount++;
  }

  // Layer 3A: Official Adventist Organizational Directory congregations (PRIMARY master source when acquired)
  let directoryAddedCount = 0;
  const claimedOsmIds = new Set();
  for (const d of directoryDoc.congregations ?? []) {
    if (entityById.has(d.entity_id)) continue;
    const ancestors = resolveOrgAncestors(d.parent_structure_id, orgByStructureId);
    const region =
      (d.region_id ? { id: d.region_id, province: d.province, name: d.regency_city } : null) ??
      regionMatcher.byName(d.province, d.regency_city) ??
      regionMatcher.nearest(d.latitude, d.longitude);
    if (d.building_osm_id) claimedOsmIds.add(d.building_osm_id);

    const dirEntity = {
      entity_id: d.entity_id,
      entity_category: "church",
      entity_subtype: d.entity_subtype ?? "church",
      orgmast_type_code: d.orgmast_type_code ?? "CCH",
      name: d.name,
      name_official: d.name_official ?? d.name,
      parent_org_id: ancestors.parentOrgId,
      union_org_id: ancestors.unionOrgId,
      division_org_id: ancestors.divisionOrgId,
      country_id: d.country_id ?? "ID",
      region_id: d.region_id ?? region?.id ?? null,
      province: d.province ?? region?.province ?? null,
      regency_city: d.regency_city ?? region?.name ?? null,
      district_kecamatan: d.district_kecamatan ?? null,
      locality_village: d.locality_village ?? null,
      street_address: d.street_address ?? null,
      postal_code: d.postal_code ?? null,
      latitude: typeof d.latitude === "number" ? d.latitude : null,
      longitude: typeof d.longitude === "number" ? d.longitude : null,
      coord_precision: d.coord_precision ?? (typeof d.latitude === "number" ? "directory_single" : "none"),
      shared_coord_count: d.shared_coord_count ?? (typeof d.latitude === "number" ? 1 : 0),
      npsn: null,
      school_level: null,
      is_boarding: 0,
      accreditation: null,
      service_schedules_json: d.service_schedules ? JSON.stringify(d.service_schedules) : null,
      phone_public: d.phone_public ?? null,
      website_url: d.website_url ?? null,
      directory_url: d.directory_url ?? null,
      picture_url: d.picture_url ?? null,
      published_membership_count: d.published_membership_count ?? null,
      membership_period: d.membership_period ?? null,
      building_osm_id: d.building_osm_id ?? null,
      verification_status: d.verification_status ?? "official",
      primary_source: "adventist_directory",
      freshness_confirmed_count: d.freshness_confirmed_count ?? 0,
      last_verified_at: d.retrieved_at ?? directoryDoc.retrieved_at ?? nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: d.external_ids ?? [],
      aliases: d.aliases ?? [],
      sources: [
        {
          source_name: "Adventist Organizational Directory (GC ASTR)",
          source_url: d.directory_url ?? d.source_url ?? "https://www.adventistdirectory.org/",
          retrieved_at: d.retrieved_at ?? directoryDoc.retrieved_at ?? nowIso,
          license_note: directoryDoc.license_note
        }
      ]
    };
    mergedEntities.push(dirEntity);
    entityById.set(dirEntity.entity_id, dirEntity);
    directoryAddedCount++;
  }

  // Layer 3B: Curated local churches (skip if already reconciled into Layer 3A under the same canonical ID)
  for (const c of curatedDoc.churches ?? []) {
    if (entityById.has(c.entity_id)) continue;
    const ancestors = resolveOrgAncestors(c.parent_structure_id, orgByStructureId);
    const region =
      regionMatcher.byName(c.province, c.regency_city) ??
      regionMatcher.nearest(c.latitude, c.longitude);
    const churchEntity = {
      entity_id: c.entity_id,
      entity_category: c.entity_category ?? "church",
      entity_subtype: c.entity_subtype ?? "church",
      orgmast_type_code: c.orgmast_type_code ?? "CCH",
      name: c.name,
      name_official: c.name_official ?? c.name,
      parent_org_id: ancestors.parentOrgId,
      union_org_id: ancestors.unionOrgId,
      division_org_id: ancestors.divisionOrgId,
      country_id: c.country_id ?? "ID",
      region_id: c.region_id ?? region?.id ?? null,
      province: c.province ?? region?.province ?? null,
      regency_city: c.regency_city ?? region?.name ?? null,
      district_kecamatan: c.district_kecamatan ?? null,
      locality_village: c.locality_village ?? null,
      street_address: c.street_address ?? null,
      postal_code: c.postal_code ?? null,
      latitude: typeof c.latitude === "number" ? c.latitude : null,
      longitude: typeof c.longitude === "number" ? c.longitude : null,
      coord_precision: c.coord_precision ?? (typeof c.latitude === "number" ? "exact_building" : "none"),
      npsn: null,
      school_level: null,
      is_boarding: 0,
      accreditation: null,
      service_schedules_json: c.service_schedules ? JSON.stringify(c.service_schedules) : null,
      phone_public: c.phone_public ?? null,
      website_url: c.website_url ?? null,
      directory_url: c.directory_url ?? null,
      picture_url: c.picture_url ?? null,
      published_membership_count: c.published_membership_count ?? null,
      membership_period: c.membership_period ?? null,
      building_osm_id: c.building_osm_id ?? null,
      verification_status: c.verification_status ?? "community_verified",
      primary_source: c.primary_source ?? "community",
      freshness_confirmed_count: c.freshness_confirmed_count ?? 0,
      last_verified_at: nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: c.external_ids ?? [],
      aliases: c.aliases ?? [],
      sources: [
        {
          source_name: c.primary_source ?? "Curated Verified Source",
          source_url: c.source_url ?? null,
          retrieved_at: nowIso,
          license_note: "Verified public church reference."
        }
      ]
    };
    mergedEntities.push(churchEntity);
    entityById.set(churchEntity.entity_id, churchEntity);
  }

  // Layer 4: OpenStreetMap geographic building candidates (secondary enrichment, never overwriting official congregation identity)
  const existingChurches = mergedEntities.filter((e) => e.entity_category === "church");
  let osmAddedCount = 0;
  let osmSkippedDup = 0;

  for (const o of osmDoc.churches ?? []) {
    if (claimedOsmIds.has(`${o.osm_type}/${o.osm_id}`)) {
      osmSkippedDup++;
      continue;
    }
    const oKey = normalizeSchoolTokens(o.name).join(" ");
    const duplicate = existingChurches.find((ec) => {
      if (typeof ec.latitude === "number" && typeof o.latitude === "number") {
        if (haversineMeters(ec.latitude, ec.longitude, o.latitude, o.longitude) <= 250) return true;
      }
      return oKey.length >= 4 && normalizeSchoolTokens(ec.name).join(" ") === oKey && ec.region_id === o.region_id;
    });
    if (duplicate) {
      osmSkippedDup++;
      continue;
    }

    const ancestors = resolveOrgAncestors(o.parent_structure_id, orgByStructureId);
    const entityId = `osm:${o.osm_type}:${o.osm_id}`;
    if (entityById.has(entityId)) continue;

    const formattedOsmName = formatIndonesianCongregationName({
      nameOfficial: o.name,
      entitySubtype: o.entity_subtype ?? "church",
      locality: o.locality_village,
      allowCityStrip: false
    });
    const osmAliases = [...(o.aliases ?? [])];
    if (o.name && o.name !== formattedOsmName && !osmAliases.some((a) => a.alias_name === o.name)) {
      osmAliases.push({ alias_name: o.name, alias_type: "osm_raw" });
    }

    const osmEntity = {
      entity_id: entityId,
      entity_category: "church",
      entity_subtype: o.entity_subtype ?? "church",
      orgmast_type_code: null,
      name: formattedOsmName,
      name_official: o.name,
      parent_org_id: ancestors.parentOrgId,
      union_org_id: ancestors.unionOrgId,
      division_org_id: ancestors.divisionOrgId,
      country_id: "ID",
      region_id: o.region_id ?? null,
      province: o.province ?? null,
      regency_city: o.regency_city ?? null,
      district_kecamatan: o.district_kecamatan ?? null,
      locality_village: o.locality_village ?? null,
      street_address: o.street_address ?? null,
      postal_code: o.postal_code ?? null,
      latitude: o.latitude,
      longitude: o.longitude,
      coord_precision: "exact_building",
      npsn: null,
      school_level: null,
      is_boarding: 0,
      accreditation: null,
      service_schedules_json: null,
      phone_public: null,
      website_url: o.website_url ?? null,
      directory_url: null,
      picture_url: null,
      published_membership_count: null,
      membership_period: null,
      building_osm_id: `${o.osm_type}/${o.osm_id}`,
      verification_status: "osm_unverified",
      primary_source: "osm",
      freshness_confirmed_count: 0,
      last_verified_at: osmDoc.retrieved_at ?? nowIso,
      is_active: 1,
      updated_at: nowIso,
      external_ids: [{ source_system: "osm_id", external_id: `${o.osm_type}/${o.osm_id}` }],
      aliases: osmAliases,
      sources: [
        {
          source_name: "OpenStreetMap",
          source_url: `https://www.openstreetmap.org/${o.osm_type}/${o.osm_id}`,
          retrieved_at: osmDoc.retrieved_at ?? nowIso,
          license_note: osmDoc.license_note
        }
      ]
    };
    mergedEntities.push(osmEntity);
    entityById.set(entityId, osmEntity);
    existingChurches.push(osmEntity);
    osmAddedCount++;
  }

  const counts = {
    total: mergedEntities.length,
    church: mergedEntities.filter((e) => e.entity_category === "church").length,
    school: mergedEntities.filter((e) => e.entity_category === "school").length,
    health: mergedEntities.filter((e) => e.entity_category === "health").length,
    media: mergedEntities.filter((e) => e.entity_category === "media").length,
    publishing: mergedEntities.filter((e) => e.entity_category === "publishing").length,
    with_gps: mergedEntities.filter((e) => typeof e.latitude === "number" && typeof e.longitude === "number").length
  };

  // Build country-ID.db + .db.gz
  const idDbPath = path.join(DIST_DIR, "country-ID.db");
  const idGzPath = path.join(DIST_DIR, "country-ID.db.gz");
  insertDataset(idDbPath, {
    countries: countriesDoc.countries,
    organizations: enrichedOrganizations,
    entities: mergedEntities,
    redirects: redirectsDoc.redirects ?? [],
    metadata: {
      schema_version: "1",
      pack_id: "ID",
      dataset_version: datasetVersion,
      orgmast_period_id: String(orgsDoc.period_id ?? ""),
      built_at_utc: nowIso,
      entity_count: String(counts.total),
      church_count: String(counts.church),
      school_count: String(counts.school),
      health_count: String(counts.health),
      with_gps_count: String(counts.with_gps)
    }
  });
  gzipDeterministic(idDbPath, idGzPath);

  // Build core-org-global.db + .db.gz (countries + 992 global organizations only)
  const coreDbPath = path.join(DIST_DIR, "core-org-global.db");
  const coreGzPath = path.join(DIST_DIR, "core-org-global.db.gz");
  insertDataset(coreDbPath, {
    countries: countriesDoc.countries,
    organizations: enrichedOrganizations,
    entities: [],
    redirects: [],
    metadata: {
      schema_version: "1",
      pack_id: "CORE-GLOBAL",
      dataset_version: datasetVersion,
      orgmast_period_id: String(orgsDoc.period_id ?? ""),
      built_at_utc: nowIso,
      country_count: String(countriesDoc.countries.length),
      organization_count: String(orgsDoc.organizations.length)
    }
  });
  gzipDeterministic(coreDbPath, coreGzPath);

  const idGzSha = sha256File(idGzPath);
  const idDbSha = sha256File(idDbPath);
  const coreGzSha = sha256File(coreGzPath);
  const coreDbSha = sha256File(coreDbPath);

  const releaseTag = `directory-${datasetVersion}`;
  const releaseBase = `https://github.com/AiWerek-Tech/sabatku-church-data/releases/download/${releaseTag}`;

  const countriesManifest = {
    ID: {
      packId: "ID",
      countryName: "Indonesia",
      namingConvention: "indonesian_gmahk",
      fileName: "country-ID.db.gz",
      url: `${releaseBase}/country-ID.db.gz`,
      compressedBytes: fs.statSync(idGzPath).size,
      uncompressedBytes: fs.statSync(idDbPath).size,
      sha256Compressed: idGzSha,
      sha256Uncompressed: idDbSha,
      counts
    }
  };

  const shaLines = [
    `${coreGzSha}  core-org-global.db.gz`,
    `${idGzSha}  country-ID.db.gz`
  ];

  // Build additional international country packs (e.g. MY, TL) preserving official English names
  for (const cc of intlCountryCodes) {
    const doc = readJson(path.join(countriesRoot, cc, "directory-entities.json"));
    const intlEntities = (doc.entities ?? []).map((e) => ({
      ...e,
      service_schedules_json: e.service_schedules ? JSON.stringify(e.service_schedules) : null,
      freshness_confirmed_count: e.freshness_confirmed_count ?? 0,
      is_active: 1,
      updated_at: nowIso,
      sources: [
        {
          source_name: "Adventist Organizational Directory (GC ASTR)",
          source_url: e.directory_url ?? e.source_url ?? "https://www.adventistdirectory.org/",
          retrieved_at: e.retrieved_at ?? doc.retrieved_at ?? nowIso,
          license_note: doc.license_note
        }
      ]
    }));

    const intlCounts = {
      total: intlEntities.length,
      church: intlEntities.filter((e) => e.entity_category === "church").length,
      school: intlEntities.filter((e) => e.entity_category === "school").length,
      health: intlEntities.filter((e) => e.entity_category === "health").length,
      media: intlEntities.filter((e) => e.entity_category === "media").length,
      publishing: intlEntities.filter((e) => e.entity_category === "publishing").length,
      with_gps: intlEntities.filter((e) => typeof e.latitude === "number" && typeof e.longitude === "number").length
    };

    const ccDbPath = path.join(DIST_DIR, `country-${cc}.db`);
    const ccGzPath = path.join(DIST_DIR, `country-${cc}.db.gz`);
    insertDataset(ccDbPath, {
      countries: countriesDoc.countries,
      organizations: enrichedOrganizations,
      entities: intlEntities,
      redirects: [],
      metadata: {
        schema_version: "1",
        pack_id: cc,
        naming_convention: doc.naming_convention ?? "official_english",
        dataset_version: datasetVersion,
        orgmast_period_id: String(orgsDoc.period_id ?? ""),
        built_at_utc: nowIso,
        entity_count: String(intlCounts.total),
        church_count: String(intlCounts.church),
        school_count: String(intlCounts.school),
        health_count: String(intlCounts.health),
        with_gps_count: String(intlCounts.with_gps)
      }
    });
    gzipDeterministic(ccDbPath, ccGzPath);

    const ccGzSha = sha256File(ccGzPath);
    const ccDbSha = sha256File(ccDbPath);
    countriesManifest[cc] = {
      packId: cc,
      countryName: doc.country_name ?? cc,
      namingConvention: doc.naming_convention ?? "official_english",
      fileName: `country-${cc}.db.gz`,
      url: `${releaseBase}/country-${cc}.db.gz`,
      compressedBytes: fs.statSync(ccGzPath).size,
      uncompressedBytes: fs.statSync(ccDbPath).size,
      sha256Compressed: ccGzSha,
      sha256Uncompressed: ccDbSha,
      counts: intlCounts
    };
    shaLines.push(`${ccGzSha}  country-${cc}.db.gz`);
    console.log(`country-${cc}.db.gz:      ${(fs.statSync(ccGzPath).size / 1024).toFixed(1)} KB (raw ${(fs.statSync(ccDbPath).size / 1024).toFixed(1)} KB) | counts:`, intlCounts);
  }

  const manifest = {
    schemaVersion: 1,
    datasetVersion,
    generatedAt: nowIso,
    orgmastPeriodId: orgsDoc.period_id,
    attributions: [
      "GC ASTR / OrgMast, Adventist Organizational Directory & Adventist Yearbook",
      "Kemendikdasmen Dapodik (Sekolah Advent Indonesia)",
      "© OpenStreetMap contributors (ODbL)",
      "© OpenFreeMap · OpenMapTiles"
    ],
    packs: {
      coreGlobal: {
        packId: "CORE-GLOBAL",
        fileName: "core-org-global.db.gz",
        url: `${releaseBase}/core-org-global.db.gz`,
        compressedBytes: fs.statSync(coreGzPath).size,
        uncompressedBytes: fs.statSync(coreDbPath).size,
        sha256Compressed: coreGzSha,
        sha256Uncompressed: coreDbSha,
        countryCount: countriesDoc.countries.length,
        organizationCount: orgsDoc.organizations.length
      },
      countries: countriesManifest
    }
  };

  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.writeFileSync(
    path.join(PUBLIC_DIR, "index.html"),
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>SabatKu Directory Data</title></head><body><h1>SabatKu Connect Directory Distribution</h1><p>Manifest: <a href="./manifest.json">manifest.json</a> (v${datasetVersion})</p></body></html>\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(DIST_DIR, "SHA256SUMS.txt"),
    shaLines.join("\n") + "\n",
    "utf8"
  );

  console.log("=== Directory SQLite Build Complete ===");
  console.log(`Version: ${datasetVersion}`);
  console.log(`Counts (ID):`, counts);
  console.log(`Reconciliation: directoryAdded=${directoryAddedCount}, dapodikMerged=${dapodikMergedCount}, dapodikAdded=${dapodikAddedCount}, osmAdded=${osmAddedCount}, osmSkippedDup=${osmSkippedDup}`);
  console.log(`core-org-global.db.gz: ${(fs.statSync(coreGzPath).size / 1024).toFixed(1)} KB (raw ${(fs.statSync(coreDbPath).size / 1024).toFixed(1)} KB)`);
  console.log(`country-ID.db.gz:      ${(fs.statSync(idGzPath).size / 1024).toFixed(1)} KB (raw ${(fs.statSync(idDbPath).size / 1024).toFixed(1)} KB)`);
}

main();
