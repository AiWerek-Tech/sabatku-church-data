import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MASTER_DIR = path.join(ROOT, "data", "master");
const COUNTRIES_DIR = path.join(ROOT, "data", "countries");
const DATA_BASE = process.env.SABATKU_UNION_DATA_DIR ?? path.join(ROOT, "sources", "raw", "unions");

const COUNTRY_CONFIGS = {
  MY: {
    country_id: "MY",
    country_name: "Malaysia",
    default_input: path.join(DATA_BASE, "Malaysia", "MALU_507.json"),
    bounds: { minLat: 0.5, maxLat: 7.6, minLng: 99.5, maxLng: 119.5 }
  },
  TL: {
    country_id: "TL",
    country_name: "Timor-Leste",
    default_input: path.join(DATA_BASE, "Timor-Leste", "ETIM_5.json"),
    bounds: { minLat: -9.6, maxLat: -8.1, minLng: 124.0, maxLng: 127.5 }
  }
};

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

function cleanStr(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s.length > 0 ? s : null;
}

function cleanMultiline(v) {
  if (v === null || v === undefined) return null;
  const lines = String(v)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines.join(", ") : null;
}

function cleanLocality(lokasi, countryName) {
  const s = cleanStr(lokasi);
  if (!s) return null;
  const escaped = countryName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return s
    .replace(new RegExp(`,?\\s*${escaped}$`, "i"), "")
    .replace(/,+$/g, "")
    .trim() || null;
}

function extractPostalCode(alamat) {
  if (!alamat) return null;
  const m = String(alamat).match(/\b(\d{5})\b/);
  return m ? m[1] : null;
}

function isValidCoord(lat, lng, bounds) {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0) &&
    lat >= bounds.minLat &&
    lat <= bounds.maxLat &&
    lng >= bounds.minLng &&
    lng <= bounds.maxLng
  );
}

function mapCoordPrecision(lat, lng, statusPeta) {
  if (lat === null || lng === null) return "none";
  if (statusPeta === "Titik bersama") return "directory_shared";
  return "directory_single";
}

function formatIsoDate(dateStr, fallbackIso) {
  if (!dateStr) return fallbackIso;
  const parsed = Date.parse(dateStr);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  return fallbackIso;
}

function parseWorshipSchedules(ibadahText) {
  if (!ibadahText) return null;
  const lines = String(ibadahText)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  return lines.map((line) => {
    const idx = line.indexOf(":");
    if (idx > 0) {
      return {
        label: line.slice(0, idx).trim(),
        schedule: line.slice(idx + 1).trim(),
        source: "adventist_directory"
      };
    }
    return { label: "Service", schedule: line, source: "adventist_directory" };
  });
}

function mapInstitutionCategory(kategori, jenis, nama) {
  const j = `${jenis ?? ""} ${nama ?? ""}`.toUpperCase();
  if (kategori === "Pendidikan") {
    let schoolLevel = "SECONDARY";
    let subtype = "secondary";
    let isBoarding = 0;
    if (j.includes("COLLEGE") || j.includes("UNIVERSITY") || j.includes("MID-LEVEL")) {
      schoolLevel = "TERTIARY";
      subtype = "college";
    } else if (j.includes("BOARDING")) {
      schoolLevel = "SECONDARY";
      subtype = "academy_boarding";
      isBoarding = 1;
    } else if (j.includes("PRIMARY") || j.includes("ELEMENTARY")) {
      schoolLevel = "PRIMARY";
      subtype = "primary";
    }
    return {
      entity_category: "school",
      entity_subtype: subtype,
      orgmast_type_code: isBoarding ? "ESCB" : schoolLevel === "TERTIARY" ? "EM" : "ESC",
      school_level: schoolLevel,
      is_boarding: isBoarding
    };
  }
  if (kategori === "Medis" || kategori === "Medis dan penerbangan") {
    const isHosp = j.includes("HOSPITAL");
    return {
      entity_category: "health",
      entity_subtype: isHosp ? "hospital" : "clinic",
      orgmast_type_code: isHosp ? "MH" : "MC",
      school_level: null,
      is_boarding: 0
    };
  }
  if (kategori === "Penerbitan") {
    return {
      entity_category: "publishing",
      entity_subtype: "publishing_house",
      orgmast_type_code: "P",
      school_level: null,
      is_boarding: 0
    };
  }
  if (kategori === "Media") {
    return {
      entity_category: "media",
      entity_subtype: "media_center",
      orgmast_type_code: "OM",
      school_level: null,
      is_boarding: 0
    };
  }
  return {
    entity_category: "other",
    entity_subtype: "institution",
    orgmast_type_code: null,
    school_level: null,
    is_boarding: 0
  };
}

function inferStateProvince(countryId, parentStructureId, streetAddress) {
  if (countryId === "MY") {
    if (parentStructureId === 13099 || parentStructureId === 1009358) return "Sabah";
    if (parentStructureId === 13098) return "Sarawak";
    const addr = String(streetAddress ?? "");
    for (const st of [
      "Kuala Lumpur", "Selangor", "Penang", "Pulau Pinang", "Perak", "Johor",
      "Kedah", "Melaka", "Malacca", "Negeri Sembilan", "Pahang", "Terengganu",
      "Kelantan", "Perlis", "Putrajaya", "Labuan", "Sabah", "Sarawak"
    ]) {
      if (new RegExp(`\\b${st}\\b`, "i").test(addr)) {
        if (st.toLowerCase() === "pulau pinang") return "Penang";
        if (st.toLowerCase() === "malacca") return "Melaka";
        return st;
      }
    }
  }
  return null;
}

function importCountry(countryId, customInputPath) {
  const cfg = COUNTRY_CONFIGS[countryId];
  if (!cfg) {
    throw new Error(`Unsupported country code: ${countryId}. Supported: ${Object.keys(COUNTRY_CONFIGS).join(", ")}`);
  }

  const inputPath = customInputPath ?? cfg.default_input;
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found for ${countryId}: ${inputPath}`);
  }

  const orgs = readJson(path.join(MASTER_DIR, "organizations.json")).organizations;
  const orgByStructureId = new Map(orgs.map((o) => [o.structure_id, o]));
  const pkg = readJson(inputPath);
  const snapshotDate = pkg.tanggal ?? new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  const entities = [];
  const orgEnrichments = [];
  const seenIds = new Set();
  const unresolvedOrgs = [];
  const invalidCoordsRejected = [];
  const piiStripped = { phone: 0, email: 0 };

  for (const rec of pkg.entitas) {
    const dirId = String(rec.id).trim();
    if (seenIds.has(dirId)) continue;
    seenIds.add(dirId);

    const detail = rec.detail ?? {};
    const isProfileVerified = detail.status === "Terverifikasi";
    const validCoord = isValidCoord(detail.latitude, detail.longitude, cfg.bounds);
    const lat = validCoord ? Number(detail.latitude.toFixed(6)) : null;
    const lng = validCoord ? Number(detail.longitude.toFixed(6)) : null;
    if (detail.latitude != null && !validCoord) {
      invalidCoordsRejected.push({ id: dirId, nama: rec.nama, lat: detail.latitude, lng: detail.longitude });
    }

    const coordPrecision = mapCoordPrecision(lat, lng, detail.status_peta);
    const sharedCount = lat === null ? 0 : (Number.isFinite(detail.jumlah_entitas_pada_titik) ? detail.jumlah_entitas_pada_titik : 1);
    const streetAddress = cleanMultiline(detail.alamat);
    const postalCode = extractPostalCode(detail.alamat);
    const locality = cleanLocality(rec.lokasi, cfg.country_name);
    const websiteUrl = cleanStr(rec.website ?? detail.website);
    const lastVerifiedAt = formatIsoDate(detail.updated, `${snapshotDate}T00:00:00.000Z`);

    // 1. Administrative Units (Union / Conference / Mission)
    if (rec.kategori === "Uni" || rec.kategori === "Wilayah") {
      const sid = Number(dirId);
      if (!orgByStructureId.has(sid)) {
        unresolvedOrgs.push({ id: dirId, nama: rec.nama, kategori: rec.kategori });
        continue;
      }
      orgEnrichments.push({
        structure_id: sid,
        orgmast_code: cleanStr(detail.orgmast_id),
        admfield_id: cleanStr(detail.admfield_id),
        name: cleanStr(rec.nama),
        directory_url: cleanStr(rec.profil),
        website_url: websiteUrl,
        street_address: streetAddress,
        postal_code: postalCode,
        phone_public: cleanStr(detail.telepon),
        email_public: cleanStr(detail.email),
        statistics_text: cleanStr(detail.statistik),
        latitude: lat,
        longitude: lng,
        coord_precision: coordPrecision,
        last_verified_at: lastVerifiedAt
      });
      continue;
    }

    // 2. Non-Admin Entities (Congregations + Schools + Hospitals + Publishing + Media)
    // Keep original English name verbatim (NO Indonesian GMAHK prefixing!)
    const parentSid = Number(rec.induk_id);
    const parentOrg = orgByStructureId.get(parentSid);
    if (!parentOrg) {
      unresolvedOrgs.push({ id: dirId, nama: rec.nama, induk_id: rec.induk_id, induk: rec.induk });
      continue;
    }

    const ancestors = parentOrg.tree_path.split("|").map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const officialName = cleanStr(rec.nama);
    const isCongregation = rec.kategori === "Jemaat";

    let catMeta;
    if (isCongregation) {
      const isCompany = String(rec.jenis).toLowerCase() === "company";
      catMeta = {
        entity_category: "church",
        entity_subtype: isCompany ? "company" : "church",
        orgmast_type_code: isCompany ? "CCO" : "CCH",
        school_level: null,
        is_boarding: 0
      };
      if (detail.telepon) piiStripped.phone++;
      if (detail.email) piiStripped.email++;
    } else {
      catMeta = mapInstitutionCategory(rec.kategori, rec.jenis, officialName);
    }

    const externalIds = [{ source_system: "adventist_directory_id", external_id: dirId }];
    if (cleanStr(detail.orgmast_id)) {
      externalIds.push({ source_system: "orgmast_code", external_id: cleanStr(detail.orgmast_id) });
    }

    entities.push({
      entity_id: `adir:${dirId}`,
      entity_category: catMeta.entity_category,
      entity_subtype: catMeta.entity_subtype,
      orgmast_type_code: catMeta.orgmast_type_code,
      name: officialName,
      name_official: officialName,
      parent_structure_id: parentSid,
      parent_org_id: parentOrg.org_id,
      union_org_id: ancestors[2] ? `org:${ancestors[2]}` : (parentOrg.level === 2 ? parentOrg.org_id : null),
      division_org_id: ancestors[1] ? `org:${ancestors[1]}` : "org:13370",
      country_id: cfg.country_id,
      region_id: null,
      province: inferStateProvince(cfg.country_id, parentSid, streetAddress),
      regency_city: locality,
      district_kecamatan: null,
      locality_village: locality,
      street_address: streetAddress,
      postal_code: postalCode,
      latitude: lat,
      longitude: lng,
      coord_precision: coordPrecision,
      shared_coord_count: sharedCount,
      npsn: null,
      school_level: catMeta.school_level,
      is_boarding: catMeta.is_boarding,
      accreditation: null,
      service_schedules: isCongregation ? parseWorshipSchedules(detail.ibadah) : null,
      phone_public: isCongregation ? null : cleanStr(detail.telepon),
      website_url: websiteUrl,
      directory_url: cleanStr(rec.profil),
      published_membership_count: isCongregation && Number.isFinite(detail.anggota) ? detail.anggota : null,
      membership_period: isCongregation && Number.isFinite(detail.anggota) ? `directory_snapshot_${snapshotDate}` : null,
      building_osm_id: null,
      verification_status: isProfileVerified ? "official" : "partial",
      primary_source: "adventist_directory",
      last_verified_at: lastVerifiedAt,
      source_url: cleanStr(rec.profil),
      retrieved_at: `${snapshotDate}T00:00:00.000Z`,
      external_ids: externalIds,
      aliases: []
    });
  }

  entities.sort((a, b) => a.entity_category.localeCompare(b.entity_category) || a.name.localeCompare(b.name));

  const outDir = path.join(COUNTRIES_DIR, cfg.country_id);
  writeJson(path.join(outDir, "directory-entities.json"), {
    country_id: cfg.country_id,
    country_name: cfg.country_name,
    naming_convention: "official_english",
    source: "adventist_organizational_directory",
    source_file: path.basename(inputPath),
    snapshot_date: snapshotDate,
    retrieved_at: nowIso,
    license_note: "Official Seventh-day Adventist Organizational Directory (GC ASTR).",
    count: entities.length,
    entities
  });

  writeJson(path.join(outDir, "organization-enrichment.json"), {
    country_id: cfg.country_id,
    source: "adventist_organizational_directory",
    snapshot_date: snapshotDate,
    count: orgEnrichments.length,
    organizations: orgEnrichments
  });

  const byCat = {};
  for (const e of entities) {
    byCat[e.entity_category] = (byCat[e.entity_category] ?? 0) + 1;
  }

  const summary = {
    country_id: cfg.country_id,
    country_name: cfg.country_name,
    naming_convention: "official_english",
    total_input_records: pkg.entitas.length,
    organizations_enriched: orgEnrichments.length,
    entities_imported: entities.length,
    by_category: byCat,
    churches_cch: entities.filter((e) => e.orgmast_type_code === "CCH").length,
    companies_cco: entities.filter((e) => e.orgmast_type_code === "CCO").length,
    verified_official: entities.filter((e) => e.verification_status === "official").length,
    partial_pending: entities.filter((e) => e.verification_status === "partial").length,
    with_gps: entities.filter((e) => e.latitude !== null).length,
    pii_stripped_on_congregations: piiStripped,
    unresolved_orgs: unresolvedOrgs.length,
    invalid_coords_rejected: invalidCoordsRejected.length
  };
  console.log(`=== COUNTRY IMPORT COMPLETE: ${cfg.country_id} (${cfg.country_name}) ===`);
  console.log(JSON.stringify(summary, null, 2));
  if (unresolvedOrgs.length > 0) console.warn("UNRESOLVED ORGS:", unresolvedOrgs);
  if (invalidCoordsRejected.length > 0) console.warn("INVALID COORDS REJECTED:", invalidCoordsRejected);
}

function main() {
  const args = process.argv.slice(2);
  const countryIdx = args.indexOf("--country");
  const inputIdx = args.indexOf("--input");

  if (countryIdx !== -1 && args[countryIdx + 1]) {
    const code = args[countryIdx + 1].toUpperCase();
    const customInput = inputIdx !== -1 ? args[inputIdx + 1] : null;
    importCountry(code, customInput);
    return;
  }

  for (const code of Object.keys(COUNTRY_CONFIGS)) {
    const cfg = COUNTRY_CONFIGS[code];
    if (fs.existsSync(cfg.default_input)) {
      importCountry(code, cfg.default_input);
    } else {
      console.log(`Skipping ${code}: default input not found at ${cfg.default_input}`);
    }
  }
}

main();
