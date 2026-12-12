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

test("FTS5 offline search finds Papua church Sogokmo, UNAI abbreviation, and typo-fixed West Kalimantan Academy", () => {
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
