import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const DB_PATH = path.join(ROOT, "dist", "country-ID.db");
const GZ_PATH = path.join(ROOT, "dist", "country-ID.db.gz");
const MANIFEST_PATH = path.join(ROOT, "public", "manifest.json");

function assert(condition, message) {
  if (!condition) {
    throw new Error(`VALIDATION FAILED: ${message}`);
  }
}

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function main() {
  assert(fs.existsSync(DB_PATH), `Missing database ${DB_PATH}`);
  assert(fs.existsSync(GZ_PATH), `Missing compressed package ${GZ_PATH}`);
  assert(fs.existsSync(MANIFEST_PATH), `Missing manifest ${MANIFEST_PATH}`);

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert(manifest.schemaVersion === 1, "Manifest schemaVersion must be 1");
  assert(manifest.packs.countries.ID.sha256Compressed === sha256(GZ_PATH), "SHA-256 mismatch on country-ID.db.gz");
  assert(manifest.packs.countries.ID.sha256Uncompressed === sha256(DB_PATH), "SHA-256 mismatch on country-ID.db");

  const db = new DatabaseSync(DB_PATH, { readOnly: true });

  // 1. SQLite structural integrity & FK checks
  const integrity = db.prepare("PRAGMA integrity_check").all();
  assert(integrity.length === 1 && integrity[0].integrity_check === "ok", `integrity_check failed: ${JSON.stringify(integrity)}`);
  const fkErrors = db.prepare("PRAGMA foreign_key_check").all();
  assert(fkErrors.length === 0, `foreign_key_check errors: ${JSON.stringify(fkErrors)}`);

  // 2. Countries trimmed properly
  const untrimmedCountries = db.prepare("SELECT country_id, name FROM countries WHERE name != TRIM(name)").all();
  assert(untrimmedCountries.length === 0, `Untrimmed country names found: ${untrimmedCountries.length}`);

  // 3. Exact 2026 Indonesia structure: 3 Unions + 24 Fields + Indonesian localization & UI short names
  const idUnions = db.prepare("SELECT structure_id, orgmast_code, display_abbrev, name, name_id FROM organizations WHERE structure_id IN (13131, 13408, 1012194)").all();
  assert(idUnions.length === 3, `Expected 3 Indonesian Unions, got ${idUnions.length}`);
  const expectedUnions = new Map([
    [13408, { code: "EIUC", abbrev: "EIUC/UKIKT", nameId: "Uni Konferens Indonesia Kawasan Timur" }],
    [13131, { code: "WIUM", abbrev: "CIUM/UIKT", nameId: "Uni Indonesia Kawasan Tengah" }],
    [1012194, { code: "WEIN", abbrev: "WIUM/UIKB", nameId: "Uni Indonesia Kawasan Barat" }]
  ]);
  for (const u of idUnions) {
    const exp = expectedUnions.get(u.structure_id);
    assert(u.orgmast_code === exp.code, `Backend orgmast_code for ${u.structure_id} must remain '${exp.code}', got '${u.orgmast_code}'`);
    assert(u.display_abbrev === exp.abbrev, `UI display_abbrev for ${u.structure_id} must be '${exp.abbrev}', got '${u.display_abbrev}'`);
    assert(u.name_id === exp.nameId, `Indonesian name_id for ${u.structure_id} must be '${exp.nameId}', got '${u.name_id}'`);
  }

  const idFields = db.prepare("SELECT structure_id, name, name_id FROM organizations WHERE parent_structure_id IN (13131, 13408, 1012194) AND level = 3").all();
  assert(idFields.length === 24, `Expected 24 Indonesian Conferences/Missions/Regions, got ${idFields.length}`);
  const missingNameId = db.prepare(`
    SELECT structure_id, name, name_id FROM organizations
    WHERE (structure_id IN (10010, 13370, 13131, 13408, 1012194) OR parent_structure_id IN (13131, 13408, 1012194))
      AND (name_id IS NULL OR TRIM(name_id) = '')
  `).all();
  assert(missingNameId.length === 0, `Missing Indonesian name_id on organizations: ${JSON.stringify(missingNameId)}`);

  const englishLeakInIdOrgs = db.prepare(`
    SELECT structure_id, name_id FROM organizations
    WHERE (structure_id IN (13370, 13131, 13408, 1012194) OR parent_structure_id IN (13131, 13408, 1012194))
      AND (name_id LIKE '%Mission%' OR name_id LIKE '%Conference%' OR name_id LIKE '%Region%' OR name_id LIKE '%Division%')
  `).all();
  assert(englishLeakInIdOrgs.length === 0, `English org term leaked into Indonesian name_id: ${JSON.stringify(englishLeakInIdOrgs)}`);

  // 3b. Local congregation naming quality guards (no doubled prefixes, no trailing 'Church', Maima Wamena check)
  const doubledPrefixes = db.prepare(`
    SELECT entity_id, name, name_official FROM entities
    WHERE entity_category = 'church' AND (
      name LIKE 'GMAHK Jemaat GMAHK%'
      OR name LIKE 'GMAHK Jemaat Jemaat%'
      OR name LIKE 'GMAHK Perkumpulan Perkumpulan%'
      OR name LIKE 'GMAHK Perkumpulan GMAHK%'
      OR name LIKE 'GMAHK Cabang Cab.%'
      OR name LIKE '% Church'
      OR name LIKE '% Mission'
      OR name LIKE '% Conference'
    )
  `).all();
  assert(doubledPrefixes.length === 0, `Malformed church display names found: ${JSON.stringify(doubledPrefixes.slice(0, 10))}`);

  const maima = db.prepare("SELECT entity_id, name, name_official FROM entities WHERE name_official = 'Maima Wamena'").get();
  if (maima) {
    assert(maima.name === "GMAHK Jemaat Maima", `Expected 'Maima Wamena' to display as 'GMAHK Jemaat Maima', got '${maima.name}'`);
  }

  // 4. Coordinate honesty checks: NEVER allow Indonesia country centroid or (0,0) or out-of-bounds
  const badCoords = db.prepare(`
    SELECT entity_id, name, latitude, longitude FROM entities
    WHERE country_id = 'ID' AND latitude IS NOT NULL AND (
      (ABS(latitude - (-0.789275)) < 0.0001 AND ABS(longitude - 113.921327) < 0.0001)
      OR (latitude = 0 AND longitude = 0)
      OR latitude < -11.5 OR latitude > 6.5 OR longitude < 94.5 OR longitude > 141.5
    )
  `).all();
  assert(badCoords.length === 0, `Invalid or country-centroid coordinates found: ${JSON.stringify(badCoords.slice(0, 5))}`);

  // 5. No duplicate NPSN
  const dupNpsn = db.prepare(`
    SELECT npsn, COUNT(*) AS c FROM entities
    WHERE npsn IS NOT NULL GROUP BY npsn HAVING c > 1
  `).all();
  assert(dupNpsn.length === 0, `Duplicate NPSN found: ${JSON.stringify(dupNpsn)}`);

  // 5b. No foreign-country leakage or non-Adventist mis-tagged churches in Indonesia pack
  const foreignOrNonAdventist = db.prepare(`
    SELECT entity_id, name, province, regency_city FROM entities
    WHERE country_id = 'ID' AND (
      name LIKE '%Singapore%' OR name LIKE '%Malaysia%' OR name LIKE '%Kuala Lumpur%'
      OR name LIKE '%Kota Kinabalu%' OR name LIKE '%Tawau%' OR name LIKE '%General Santos%'
      OR name LIKE '%Dili %' OR name LIKE '%Malacca%'
      OR (entity_id LIKE 'osm:%' AND name LIKE '%Miri%')
      OR name LIKE 'GKI %' OR name LIKE 'GMIT %' OR name LIKE 'HKBP %' OR name LIKE 'GBI %' OR name LIKE 'GPdI %'
    )
  `).all();
  assert(foreignOrNonAdventist.length === 0, `Foreign or non-Adventist entries leaked into ID pack: ${JSON.stringify(foreignOrNonAdventist)}`);

  // 5c. Regression guard: Bandung Academy must NOT absorb Cimindi's NPSN (20219760)
  const badBandungMerge = db.prepare(`
    SELECT entity_id, name, npsn FROM entities
    WHERE name = 'Bandung Academy' AND npsn = '20219760'
  `).all();
  assert(badBandungMerge.length === 0, "False merge detected: Bandung Academy absorbed SMAS Advent Cimindi (20219760)");

  // 5d. All Dapodik schools must map to a valid Indonesia region_id
  const unmappedDapodik = db.prepare(`
    SELECT entity_id, name, province, regency_city FROM entities
    WHERE primary_source = 'dapodik' AND region_id IS NULL
  `).all();
  assert(unmappedDapodik.length === 0, `Unmapped Dapodik schools (null region_id): ${unmappedDapodik.length}`);

  // 6. FTS5 search smoke tests (Indonesian churches, schools, aliases, Union UI abbrevs, Indonesian org names across all 3 Unions)
  for (const term of ["sogokmo", "maima", "unai", "wamena", "kalimantan", "bandung", "medan", "pekanbaru", "ukikt", "uikt", "uikb", "cium"]) {
    const hits = db.prepare("SELECT entity_id FROM directory_fts WHERE directory_fts MATCH ? LIMIT 5").all(term);
    assert(hits.length > 0, `FTS5 search returned 0 results for '${term}'`);
  }

  const summary = db.prepare(`
    SELECT entity_category, COUNT(*) AS count FROM entities GROUP BY entity_category ORDER BY count DESC
  `).all();

  db.close();
  console.log("=== Directory Validation PASSED (ID) ===");
  console.log("Entity breakdown (ID):", summary);

  // 7. Validate all additional international country packs registered in manifest (e.g. MY, TL)
  const INTL_BOUNDS = {
    MY: { minLat: 0.5, maxLat: 7.6, minLng: 99.5, maxLng: 119.5, fts: ["sabah", "sarawak", "penang", "alor"] },
    TL: { minLat: -9.6, maxLat: -8.1, minLng: 124.0, maxLng: 127.5, fts: ["fomento", "lospalos", "timor"] }
  };

  for (const [cc, pack] of Object.entries(manifest.packs.countries)) {
    if (cc === "ID") continue;
    const ccDbPath = path.join(ROOT, "dist", `country-${cc}.db`);
    const ccGzPath = path.join(ROOT, "dist", `country-${cc}.db.gz`);
    assert(fs.existsSync(ccDbPath), `Missing database ${ccDbPath}`);
    assert(fs.existsSync(ccGzPath), `Missing compressed package ${ccGzPath}`);
    assert(pack.sha256Compressed === sha256(ccGzPath), `SHA-256 mismatch on country-${cc}.db.gz`);
    assert(pack.sha256Uncompressed === sha256(ccDbPath), `SHA-256 mismatch on country-${cc}.db`);

    const cdb = new DatabaseSync(ccDbPath, { readOnly: true });
    try {
      const ci = cdb.prepare("PRAGMA integrity_check").all();
      assert(ci.length === 1 && ci[0].integrity_check === "ok", `${cc} integrity_check failed`);
      const cfk = cdb.prepare("PRAGMA foreign_key_check").all();
      assert(cfk.length === 0, `${cc} foreign_key_check failed: ${JSON.stringify(cfk)}`);

      const wrongCountry = cdb.prepare("SELECT COUNT(*) AS c FROM entities WHERE country_id != ?").get(cc).c;
      assert(wrongCountry === 0, `${cc} pack contains entities with wrong country_id`);

      // International packs MUST preserve original English naming (NEVER apply Indonesian GMAHK prefix!)
      const gmahkLeak = cdb.prepare("SELECT entity_id, name FROM entities WHERE name LIKE 'GMAHK %'").all();
      assert(gmahkLeak.length === 0, `${cc} pack must preserve English names without Indonesian GMAHK prefix: ${JSON.stringify(gmahkLeak.slice(0, 5))}`);

      const churchPhones = cdb.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND phone_public IS NOT NULL").get().c;
      assert(churchPhones === 0, `${cc} pack leaked personal phone numbers on local congregations`);

      const b = INTL_BOUNDS[cc];
      if (b) {
        const oob = cdb.prepare(`
          SELECT entity_id, name, latitude, longitude FROM entities
          WHERE latitude IS NOT NULL AND (latitude < ? OR latitude > ? OR longitude < ? OR longitude > ?)
        `).all(b.minLat, b.maxLat, b.minLng, b.maxLng);
        assert(oob.length === 0, `${cc} pack has out-of-bounds GPS coords: ${JSON.stringify(oob.slice(0, 5))}`);

        for (const term of b.fts) {
          const hits = cdb.prepare("SELECT entity_id FROM directory_fts WHERE directory_fts MATCH ? LIMIT 3").all(term);
          assert(hits.length > 0, `${cc} FTS5 search returned 0 results for '${term}'`);
        }
      }

      const cSummary = cdb.prepare("SELECT entity_category, COUNT(*) AS count FROM entities GROUP BY entity_category ORDER BY count DESC").all();
      console.log(`=== Directory Validation PASSED (${cc}) ===`, cSummary);
    } finally {
      cdb.close();
    }
  }
}

main();
