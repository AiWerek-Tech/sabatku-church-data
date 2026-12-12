import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("country-MY.db contains all 502 Malaysia entities (496 congregations + 6 institutions) with official English names intact", () => {
  const db = new DatabaseSync(path.join(ROOT, "dist", "country-MY.db"), { readOnly: true });
  try {
    const total = db.prepare("SELECT COUNT(*) AS c FROM entities").get().c;
    const churches = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church'").get().c;
    const cch = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE orgmast_type_code='CCH'").get().c;
    const cco = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE orgmast_type_code='CCO'").get().c;
    const schools = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='school'").get().c;
    const health = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='health'").get().c;
    const pub = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='publishing'").get().c;

    assert.equal(total, 502);
    assert.equal(churches, 496);
    assert.equal(cch, 427);
    assert.equal(cco, 69);
    assert.equal(schools, 4);
    assert.equal(health, 1);
    assert.equal(pub, 1);

    // Must preserve original English names (ZERO Indonesian GMAHK prefix)
    const gmahkCount = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE name LIKE 'GMAHK %'").get().c;
    assert.equal(gmahkCount, 0);

    const alorSetar = db.prepare("SELECT name, name_official, parent_org_id, union_org_id FROM entities WHERE entity_id='adir:144731'").get();
    assert.equal(alorSetar.name, "Alor Setar");
    assert.equal(alorSetar.name_official, "Alor Setar");
    assert.equal(alorSetar.parent_org_id, "org:13091");
    assert.equal(alorSetar.union_org_id, "org:154443");

    const penangHospital = db.prepare("SELECT name, entity_category, phone_public FROM entities WHERE entity_id='adir:13080'").get();
    assert.equal(penangHospital.name, "Penang Adventist Hospital");
    assert.equal(penangHospital.entity_category, "health");

    // Local congregations must never carry personal phone numbers
    const churchPhones = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND phone_public IS NOT NULL").get().c;
    assert.equal(churchPhones, 0);

    // Offline FTS5 search works in English
    for (const kw of ["Sabah", "Sarawak", "Penang", "Alor Setar", "Sunny Hill"]) {
      const hit = db.prepare("SELECT entity_id FROM directory_fts WHERE directory_fts MATCH ? LIMIT 1").get(`"${kw}"`);
      assert.ok(hit, `Expected FTS5 hit in Malaysia pack for '${kw}'`);
    }
  } finally {
    db.close();
  }
});

test("country-TL.db contains all 4 Timor-Leste churches under Timor-Leste Mission (32142) with official English names intact", () => {
  const db = new DatabaseSync(path.join(ROOT, "dist", "country-TL.db"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT entity_id, name, name_official, parent_org_id, division_org_id, locality_village, latitude, longitude FROM entities ORDER BY name").all();
    assert.equal(rows.length, 4);
    assert.deepEqual(
      rows.map((r) => r.name),
      ["Fomento I", "Lospalos", "Timor-Leste Mission", "Uma Tolu"]
    );
    for (const r of rows) {
      assert.equal(r.parent_org_id, "org:32142");
      assert.equal(r.division_org_id, "org:13370");
      assert.ok(!r.name.startsWith("GMAHK "), "Timor-Leste must NOT use Indonesian GMAHK prefix");
    }
    const fomento = rows.find((r) => r.name === "Fomento I");
    assert.equal(fomento.locality_village, "Dili");
    assert.ok(typeof fomento.latitude === "number" && typeof fomento.longitude === "number");

    const hit = db.prepare("SELECT entity_id FROM directory_fts WHERE directory_fts MATCH '\"Lospalos\"' LIMIT 1").get();
    assert.ok(hit, "Expected FTS5 hit for Lospalos in country-TL.db");
  } finally {
    db.close();
  }
});
