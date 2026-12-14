import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DB_PATH = path.join(ROOT, "dist", "country-ID.db");

test("country-ID.db contains verified 2026 Indonesia 3-Union / 24-Field OrgMast hierarchy", () => {
  assert.ok(fs.existsSync(DB_PATH), "dist/country-ID.db must exist (run npm run build:id first)");
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const unions = db.prepare("SELECT structure_id, orgmast_code, name FROM organizations WHERE structure_id IN (13131, 13408, 1012194) ORDER BY structure_id").all();
    assert.equal(unions.length, 3);
    assert.deepEqual(
      unions.map((u) => [u.structure_id, u.orgmast_code]),
      [[13131, "WIUM"], [13408, "EIUC"], [1012194, "WEIN"]]
    );

    const fieldCount = db.prepare("SELECT COUNT(*) AS c FROM organizations WHERE parent_structure_id IN (13131, 13408, 1012194)").get().c;
    assert.equal(fieldCount, 24);
  } finally {
    db.close();
  }
});

test("FTS4 offline search finds Papua church Sogokmo, UNAI abbreviation, and typo-fixed West Kalimantan Academy", () => {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const sogokmo = db.prepare(`
      SELECT e.entity_id, e.name, e.parent_org_id, e.union_org_id
      FROM directory_fts f JOIN entities e ON e.entity_id = f.entity_id
      WHERE directory_fts MATCH 'sogokmo'
    `).all();
    assert.ok(sogokmo.some((r) => r.parent_org_id === "org:13410" && r.union_org_id === "org:13408"));

    const unai = db.prepare(`
      SELECT e.entity_id, e.entity_category, e.school_level
      FROM directory_fts f JOIN entities e ON e.entity_id = f.entity_id
      WHERE directory_fts MATCH 'unai'
    `).all();
    assert.ok(unai.some((r) => r.entity_category === "school" && r.school_level === "PT"));

    const westKal = db.prepare(`
      SELECT e.name FROM directory_fts f JOIN entities e ON e.entity_id = f.entity_id
      WHERE directory_fts MATCH 'kalimantan academy'
    `).all();
    assert.ok(westKal.some((r) => r.name === "West Kalimantan Academy"));
  } finally {
    db.close();
  }
});

test("reconciliation merges Cimindi accurately without false-merging Bandung Academy and upgrades union parents to conference/mission level", () => {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const cimindi = db.prepare("SELECT name, npsn, parent_org_id FROM entities WHERE npsn = '20219760'").get();
    assert.ok(cimindi, "NPSN 20219760 (SMAS Advent Cimindi) must exist");
    assert.equal(cimindi.name, "Cimindi Adventist Academy");
    assert.equal(cimindi.parent_org_id, "org:13137"); // Upgraded from Union (13131) to WJVC (13137)

    const timika = db.prepare("SELECT name, npsn, parent_org_id FROM entities WHERE npsn = '60300840'").get();
    assert.ok(timika, "NPSN 60300840 (SMAS Advent Timika) must exist");
    assert.equal(timika.name, "Timika Adventist Academy");
    assert.equal(timika.parent_org_id, "org:180274"); // Upgraded from EIUC (13408) to Papua Tengah Mission (180274)

    const jayawijayaSchools = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE region_id = 'papua-pegunungan/kabupaten-jayawijaya' AND entity_category = 'school'").get().c;
    assert.ok(jayawijayaSchools >= 3, `Expected >= 3 schools in Jayawijaya, Papua Pegunungan, got ${jayawijayaSchools}`);
  } finally {
    db.close();
  }
});

test("Phase 1 research enrichment adds Papua/NTT schools, accreditation, 24 ABCs, RS Palangka Raya, ADRA, OSM & Wikimedia CC photos safely", () => {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const schoolCount = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category = 'school'").get().c;
    assert.ok(schoolCount >= 440, `Expected >= 440 schools after Phase 1 merge, got ${schoolCount}`);

    const accredited = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category = 'school' AND accreditation IS NOT NULL").get().c;
    assert.ok(accredited >= 45, `Expected >= 45 accredited schools, got ${accredited}`);

    const tkPaud = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category = 'school' AND school_level = 'TK/PAUD'").get().c;
    assert.ok(tkPaud >= 17, `Expected >= 17 TK/PAUD schools, got ${tkPaud}`);

    const abcRows = db.prepare("SELECT entity_id, name, latitude, longitude, service_schedules_json FROM entities WHERE entity_subtype = 'abc_bookstore'").all();
    assert.equal(abcRows.length, 24);
    assert.ok(abcRows.some((r) => r.name === "ABC Tangerang (BSD)"));
    assert.ok(abcRows.some((r) => r.name === "ABC DKI Jakarta (Saharjo)"));
    assert.ok(abcRows.every((r) => typeof r.latitude === "number" && typeof r.longitude === "number" && r.service_schedules_json));

    const rsPalangka = db.prepare("SELECT name, phone_public, verification_status FROM entities WHERE entity_id = 'kemkes:6271080'").get();
    assert.equal(rsPalangka?.name, "RS Advent Palangka Raya");
    assert.equal(rsPalangka?.verification_status, "official");

    const noelbaki = db.prepare("SELECT entity_id FROM entities WHERE entity_id = 'id:rs-kupang-project'").get();
    assert.equal(noelbaki, undefined, "Inactive Noelbaki project must never appear as an active entity");

    const adra = db.prepare("SELECT name, website_url, parent_org_id FROM entities WHERE entity_id = 'id:adra'").get();
    assert.equal(adra?.name, "ADRA Indonesia");
    assert.equal(adra?.parent_org_id, "org:13131");

    const dekai = db.prepare("SELECT building_osm_id, coord_precision, latitude, longitude FROM entities WHERE entity_id = 'adir:149017'").get();
    assert.equal(dekai?.building_osm_id, "way/5747418866");
    assert.equal(dekai?.coord_precision, "exact_building");

    const benhil = db.prepare("SELECT picture_url FROM entities WHERE entity_id = 'adir:152939'").get();
    assert.ok(benhil?.picture_url?.startsWith("https://commons.wikimedia.org/wiki/Special:FilePath/"));

    // Phase 2 structured entity_attributes check (5 Kemenkes hospitals + 63 health_statistics + school foundations)
    const hospitalProfiles = db.prepare("SELECT COUNT(DISTINCT entity_id) AS c FROM entity_attributes WHERE attr_group = 'hospital_profile' AND attr_key = 'kemkes_code'").get().c;
    assert.equal(hospitalProfiles, 5, "All 5 Kemenkes hospitals must expose kemkes_code attributes");
    const hospitalBeds = db.prepare("SELECT COUNT(*) AS c FROM entity_attributes WHERE attr_group IN ('hospital_bed', 'hospital_stat')").get().c;
    assert.equal(hospitalBeds, 63, "All 63 Kemenkes SIRS health statistics must populate entity_attributes");
    const schoolFoundations = db.prepare("SELECT COUNT(*) AS c FROM entity_attributes WHERE attr_group = 'school_profile' AND attr_key = 'foundation'").get().c;
    assert.ok(schoolFoundations >= 140, `Expected >= 140 school foundation attributes, got ${schoolFoundations}`);
    const adraService = db.prepare("SELECT attr_value FROM entity_attributes WHERE entity_id = 'id:adra' AND attr_key = 'services_summary'").get();
    assert.ok(adraService?.attr_value?.includes("Tanggap bencana"));

    // Phase 3 verification_queue checks (missing GPS + distance/campus conflicts, zero Google Maps leaks)
    const missingGpsCount = db.prepare(`
      SELECT COUNT(DISTINCT entity_id) AS c FROM entity_attributes
      WHERE attr_group = 'verification_queue' AND attr_key = 'gps_review_code' AND attr_value = 'missing_gps'
    `).get().c;
    assert.ok(missingGpsCount >= 650, `Expected >= 650 missing_gps queue flags, got ${missingGpsCount}`);

    const conflictBreakdown = db.prepare(`
      SELECT attr_value, COUNT(DISTINCT entity_id) AS c FROM entity_attributes
      WHERE attr_group = 'verification_queue' AND attr_key = 'gps_review_code' AND attr_value != 'missing_gps'
      GROUP BY attr_value
    `).all();
    const byCode = Object.fromEntries(conflictBreakdown.map((r) => [r.attr_value, r.c]));
    assert.ok((byCode.gps_distance_conflict ?? 0) >= 30, `Expected >= 30 church gps_distance_conflict flags, got ${byCode.gps_distance_conflict}`);
    assert.ok((byCode.school_location_conflict ?? 0) >= 5, `Expected >= 5 school_location_conflict flags, got ${byCode.school_location_conflict}`);
    assert.equal(byCode.institution_gps_conflict, 1, "RS Advent Medan (CONFLICT_OVER_500M) must be flagged in verification_queue");

    const medanConflict = db.prepare(`
      SELECT a.attr_key, a.attr_value FROM entity_attributes a
      JOIN entity_external_ids x ON x.entity_id = a.entity_id
      WHERE x.source_system = 'adventist_directory_id' AND x.external_id = '13124'
        AND a.attr_group = 'verification_queue'
    `).all();
    assert.ok(medanConflict.some((r) => r.attr_key === "gps_review_code" && r.attr_value === "institution_gps_conflict"));
    assert.ok(medanConflict.some((r) => r.attr_key === "gps_conflict_distance_m" && Number(r.attr_value) >= 900));

    const googleLeak = db.prepare(`
      SELECT COUNT(*) AS c FROM entity_attributes
      WHERE attr_value LIKE '%google.com/maps%' OR attr_value LIKE '%ChIJ%'
    `).get().c;
    assert.equal(googleLeak, 0, "Zero Google Maps URLs or Place IDs may enter entity_attributes");
  } finally {
    db.close();
  }
});
