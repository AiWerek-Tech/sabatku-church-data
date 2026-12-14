import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  isBlockedHtml,
  parseDirectorySearchHtml,
  reconcileCongregations
} from "../scripts/import-adventist-directory.mjs";
import {
  formatIndonesianCongregationName,
  applyCongregationDisplayNames
} from "../scripts/lib/congregation-name-formatter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const SAMPLE_DIRECTORY_HTML = `
<!doctype html>
<html>
<head><title>Adventist Organizational Directory - Search Results</title></head>
<body>
  <div class="summary">Total Matches: 2,245</div>
  <table class="results">
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149019">Sogokmo</a></td>
      <td>Wamena</td>
      <td>Indonesia</td>
      <td>130</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=IRJM">Papua Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149020">Yaleskomo</a></td>
      <td>Wamena</td>
      <td>Indonesia</td>
      <td>85</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=IRJM">Papua Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149001">Abepura</a></td>
      <td>Jayapura</td>
      <td>Indonesia</td>
      <td>410</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=IRJM">Papua Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149002">Yabasow</a></td>
      <td>Jayapura</td>
      <td>Indonesia</td>
      <td>52</td>
      <td>Company</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=IRJM">Papua Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149003">Yakonde</a></td>
      <td>Jayapura</td>
      <td>Indonesia</td>
      <td>64</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=IRJM">Papua Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149501">Air Mandidi</a></td>
      <td>Nabire</td>
      <td>Indonesia</td>
      <td>95</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=PATE">Papua Tengah Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149502">Sorido Biak</a></td>
      <td>Biak</td>
      <td>Indonesia</td>
      <td>140</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=PATE">Papua Tengah Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149601">Yordan Sorong</a></td>
      <td>Sorong</td>
      <td>Indonesia</td>
      <td>210</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=PABD">Papua Barat Daya Mission</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=131001">Salemba</a></td>
      <td>Jakarta</td>
      <td>Indonesia</td>
      <td>620</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=JAKC">Jakarta Conference</a></td>
    </tr>
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=131999">Kotabumi</a></td>
      <td>Lampung Utara</td>
      <td>Indonesia</td>
      <td>75</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=SSUM">South Sumatra Mission</a></td>
    </tr>
    <!-- Duplicate row to verify dedup -->
    <tr>
      <td><a href="ViewEntity.aspx?EntityID=149019">Sogokmo Duplicate</a></td>
      <td>Wamena</td>
      <td>Indonesia</td>
      <td>130</td>
      <td>Church</td>
      <td><a href="ViewAdmField.aspx?AdmFieldID=IRJM">Papua Mission</a></td>
    </tr>
  </table>
  <a href="default.aspx?CtryCode=ID&amp;EntityType=C&amp;PageIndex=1&amp;StateProv=&amp;page=searchresults">Next</a>
</body>
</html>
`;

test("detects Cloudflare challenge / blocked HTML without attempting bypass", () => {
  const cfHtml = "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>cf-turnstile</body></html>";
  assert.equal(isBlockedHtml(cfHtml, 403), true);
  const parsed = parseDirectorySearchHtml(cfHtml);
  assert.equal(parsed.blocked, true);
  assert.equal(parsed.entries.length, 0);
});

test("parses Adventist Directory search HTML dynamically including Total Matches, Next pagination, EntityID & AdmFieldID", () => {
  const parsed = parseDirectorySearchHtml(
    SAMPLE_DIRECTORY_HTML,
    "https://www.adventistdirectory.org/default.aspx?CtryCode=ID&EntityType=C&PageIndex=0&StateProv=&page=searchresults"
  );
  assert.equal(parsed.blocked, false);
  assert.equal(parsed.structureValid, true);
  assert.equal(parsed.totalMatches, 2245);
  assert.equal(parsed.hasNext, true);
  assert.equal(parsed.nextPageIndex, 1);
  assert.equal(parsed.entries.length, 11);

  const sogokmo = parsed.entries[0];
  assert.equal(sogokmo.directory_entity_id, "149019");
  assert.equal(sogokmo.name_official, "Sogokmo");
  assert.equal(sogokmo.locality, "Wamena");
  assert.equal(sogokmo.published_membership_count, 130);
  assert.equal(sogokmo.orgmast_type_code, "CCH");
  assert.equal(sogokmo.adm_field_id, "IRJM");
});

test("reconciles congregations against OrgMast 3 Unions, preserves Sogokmo canonical ID, deduplicates, and enriches OSM non-destructively", () => {
  const orgs = JSON.parse(fs.readFileSync(path.join(ROOT, "data/master/organizations.json"), "utf8")).organizations;
  const curated = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries/ID/curated-churches.json"), "utf8")).churches;
  const osm = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries/ID/osm-churches.json"), "utf8")).churches;

  const parsed = parseDirectorySearchHtml(SAMPLE_DIRECTORY_HTML);
  const result = reconcileCongregations({
    rawRecords: parsed.entries,
    organizations: orgs,
    existingCurated: curated,
    osmChurches: osm
  });

  // 11 rows minus 1 duplicate Sogokmo = 10 unique congregations across all 3 Indonesian Unions!
  assert.equal(result.stats.unique_reconciled_count, 10);
  assert.equal(result.stats.duplicate_count, 1);
  assert.equal(result.stats.unresolved_org_count, 0);

  // Verify Sogokmo preserves existing canonical entity_id without creating a second Sogokmo
  const sogokmoMatches = result.reconciled.filter((e) => /sogokmo/i.test(e.name));
  assert.equal(sogokmoMatches.length, 1);
  assert.equal(sogokmoMatches[0].entity_id, "ent:id:irjm:sogokmo");
  assert.equal(sogokmoMatches[0].parent_org_id, "org:13410");
  assert.equal(sogokmoMatches[0].union_org_id, "org:13408");
  assert.equal(sogokmoMatches[0].division_org_id, "org:13370");
  assert.ok(sogokmoMatches[0].external_ids.some((x) => x.source_system === "adventist_directory_id" && x.external_id === "149019"));

  // Verify all 8 Papua test samples + 3 Indonesian Unions resolved accurately via AdmFieldID
  assert.equal(result.reconciled.find((e) => e.name_official === "Yaleskomo")?.parent_org_id, "org:13410");
  assert.equal(result.reconciled.find((e) => e.name_official === "Abepura")?.parent_org_id, "org:13410");
  assert.equal(result.reconciled.find((e) => e.name_official === "Yabasow")?.entity_subtype, "company");
  assert.equal(result.reconciled.find((e) => e.name_official === "Yakonde")?.parent_org_id, "org:13410");
  assert.equal(result.reconciled.find((e) => e.name_official === "Air Mandidi")?.parent_org_id, "org:180274"); // PATE
  assert.equal(result.reconciled.find((e) => e.name_official === "Sorido Biak")?.parent_org_id, "org:180274"); // PATE
  assert.equal(result.reconciled.find((e) => e.name_official === "Yordan Sorong")?.parent_org_id, "org:180273"); // PABD
  assert.equal(result.reconciled.find((e) => e.name_official === "Salemba")?.union_org_id, "org:13131"); // CIUM (WIUM)
  assert.equal(result.reconciled.find((e) => e.name_official === "Kotabumi")?.union_org_id, "org:1012194"); // WIUM (WEIN)

  // Verify non-destructive OSM geographic enrichment matched Kotabumi (same SSUM field + exact normalized name)
  const kotabumi = result.reconciled.find((e) => e.name_official === "Kotabumi");
  assert.ok(kotabumi.latitude !== null && kotabumi.longitude !== null, "Kotabumi should be enriched with OSM building GPS");
  assert.ok(kotabumi.building_osm_id?.startsWith("node/") || kotabumi.building_osm_id?.startsWith("way/"));
});

test("country-ID.db contains all verified EIUC (1,176), WIUM (680), and WEIN (623) congregations (2,479 total), preserves Sogokmo canonical ID, and strips local PII", () => {
  const db = new DatabaseSync(path.join(ROOT, "dist", "country-ID.db"), { readOnly: true });
  try {
    // EIUC: 1,121 CCH + 55 CCO = 1,176
    const eiucCch = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:13408' AND orgmast_type_code='CCH'").get().c;
    const eiucCco = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:13408' AND orgmast_type_code='CCO'").get().c;
    assert.equal(eiucCch, 1121);
    assert.equal(eiucCco, 55);

    // WIUM (Central Indonesia Union Mission / CIUM/UIKT): 496 CCH + 184 CCO = 680 (100% verified, 0 partial)
    const wiumCch = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:13131' AND orgmast_type_code='CCH'").get().c;
    const wiumCco = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:13131' AND orgmast_type_code='CCO'").get().c;
    const wiumPartial = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:13131' AND verification_status='partial'").get().c;
    assert.equal(wiumCch, 496);
    assert.equal(wiumCco, 184);
    assert.equal(wiumPartial, 0);

    // WEIN (West Indonesia Union Mission / WIUM/UIKB): 484 CCH + 139 CCO = 623 (100% verified, 0 partial)
    const weinCch = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:1012194' AND orgmast_type_code='CCH'").get().c;
    const weinCco = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:1012194' AND orgmast_type_code='CCO'").get().c;
    const weinPartial = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND primary_source='adventist_directory' AND union_org_id='org:1012194' AND verification_status='partial'").get().c;
    assert.equal(weinCch, 484);
    assert.equal(weinCco, 139);
    assert.equal(weinPartial, 0);

    // Sogokmo canonical preservation + no duplicates
    const sogokmoRows = db.prepare("SELECT entity_id, published_membership_count FROM entities WHERE name_official = 'Sogokmo'").all();
    assert.equal(sogokmoRows.length, 1);
    assert.equal(sogokmoRows[0].entity_id, "ent:id:irjm:sogokmo");
    assert.equal(sogokmoRows[0].published_membership_count, 130);

    // All 8 Papua benchmark churches (EIUC) + WIUM samples must be present in FTS5
    for (const kw of ["Sogokmo", "Yaleskomo", "Abepura", "Yabasow", "Yakonde", "Air Mandidi", "Sorido Biak", "Yordan Sorong"]) {
      const hit = db.prepare(`
        SELECT e.entity_id, e.region_id FROM directory_fts f
        JOIN entities e ON e.entity_id = f.entity_id
        WHERE e.entity_category = 'church' AND directory_fts MATCH ?
      `).get(`"${kw}"`);
      assert.ok(hit, `Expected EIUC church '${kw}' in country-ID.db`);
      assert.ok(hit.region_id, `Expected region_id resolved for '${kw}'`);
    }

    // WIUM cross-field search smoke tests (Jakarta, Kalimantan, NTT, Jawa)
    for (const kw of ["Taman Harapan Jakarta", "Abor", "Adonara", "Salatiga"]) {
      const hit = db.prepare(`
        SELECT e.entity_id FROM directory_fts f
        JOIN entities e ON e.entity_id = f.entity_id
        WHERE e.entity_category = 'church' AND e.union_org_id = 'org:13131' AND directory_fts MATCH ?
      `).get(`"${kw}"`);
      assert.ok(hit, `Expected WIUM church '${kw}' in country-ID.db`);
    }

    // WEIN cross-field search smoke tests (Sumatera Utara, Riau/Kepri, Lampung, Jakarta-Banten)
    for (const kw of ["Medan", "Pekanbaru", "Batam Mas", "Daerah Sumatera Kawasan Utara", "UIKB"]) {
      const hit = db.prepare(`
        SELECT e.entity_id FROM directory_fts f
        JOIN entities e ON e.entity_id = f.entity_id
        WHERE e.entity_category = 'church' AND e.union_org_id = 'org:1012194' AND directory_fts MATCH ?
      `).get(`"${kw}"`);
      assert.ok(hit, `Expected WEIN church '${kw}' in country-ID.db`);
    }

    // Personal phone numbers must never appear on local congregation records
    const congregationPhones = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='church' AND phone_public IS NOT NULL").get().c;
    assert.equal(congregationPhones, 0);

    // Total schools must preserve the 377 baseline + Phase 1 research enrichment (>= 444) without duplicating Tincep
    const schoolCount = db.prepare("SELECT COUNT(*) AS c FROM entities WHERE entity_category='school'").get().c;
    assert.ok(schoolCount >= 444, `Expected >= 444 schools after Phase 1 merge, got ${schoolCount}`);

    // 1. UI Short names of 3 Indonesian Unions while keeping backend orgmast_code untouched
    const unions = new Map(
      db.prepare("SELECT structure_id, orgmast_code, display_abbrev, name_id FROM organizations WHERE structure_id IN (13408, 13131, 1012194)")
        .all()
        .map((r) => [r.structure_id, { ...r }])
    );
    assert.deepEqual(unions.get(13408), {
      structure_id: 13408,
      orgmast_code: "EIUC",
      display_abbrev: "EIUC/UKIKT",
      name_id: "Uni Konferens Indonesia Kawasan Timur"
    });
    assert.deepEqual(unions.get(13131), {
      structure_id: 13131,
      orgmast_code: "WIUM",
      display_abbrev: "CIUM/UIKT",
      name_id: "Uni Indonesia Kawasan Tengah"
    });
    assert.deepEqual(unions.get(1012194), {
      structure_id: 1012194,
      orgmast_code: "WEIN",
      display_abbrev: "WIUM/UIKB",
      name_id: "Uni Indonesia Kawasan Barat"
    });

    // 2. Indonesian org name localization (e.g. Papua Mission -> Daerah Misi Papua)
    const papuaMission = db.prepare("SELECT name, name_id FROM organizations WHERE structure_id = 13410").get();
    assert.equal(papuaMission.name, "Papua Mission");
    assert.equal(papuaMission.name_id, "Daerah Misi Papua");

    // 3. Local congregation naming rules in built SQLite
    const maima = db.prepare("SELECT name, name_official FROM entities WHERE name_official = 'Maima Wamena'").get();
    assert.equal(maima.name, "GMAHK Jemaat Maima");
    assert.equal(maima.name_official, "Maima Wamena");

    const wamenaKota = db.prepare("SELECT name FROM entities WHERE name_official = 'Wamena Kota'").get();
    assert.equal(wamenaKota.name, "GMAHK Jemaat Wamena Kota");

    const kobakma = db.prepare("SELECT name FROM entities WHERE name_official = 'Perkumpulan Kobakma'").get();
    assert.equal(kobakma.name, "GMAHK Perkumpulan Kobakma");

    const papuaOfficeChurch = db.prepare("SELECT name FROM entities WHERE name_official = 'Papua Mission Church'").get();
    assert.equal(papuaOfficeChurch.name, "GMAHK Jemaat Daerah Misi Papua");

    // Both "Maima Wamena" (official) and "GMAHK Jemaat Maima" (display) and "Daerah Misi Papua" must be searchable via FTS5
    const hitMaimaOfficial = db.prepare("SELECT entity_id FROM directory_fts WHERE directory_fts MATCH '\"Maima Wamena\"'").get();
    assert.ok(hitMaimaOfficial, "FTS5 must find Maima via official name 'Maima Wamena'");
    const hitDaerahMisiPapua = db.prepare("SELECT entity_id FROM directory_fts WHERE directory_fts MATCH '\"Daerah Misi Papua\"' LIMIT 1").get();
    assert.ok(hitDaerahMisiPapua, "FTS5 must find entities via Indonesian org name 'Daerah Misi Papua'");
  } finally {
    db.close();
  }
});

test("formatIndonesianCongregationName and collision guard handle all Indonesian church naming patterns cleanly", () => {
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Maima Wamena", entitySubtype: "church", locality: "Wamena" }),
    "GMAHK Jemaat Maima"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Wamena Kota", entitySubtype: "church", locality: "Wamena" }),
    "GMAHK Jemaat Wamena Kota"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Albatros - Sidoarjo", entitySubtype: "church", locality: "Sidoarjo" }),
    "GMAHK Jemaat Albatros"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Amiyaifu - Sarmi Kota", entitySubtype: "church", locality: "Sarmi" }),
    "GMAHK Jemaat Amiyaifu"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Pioneer Nabire", entitySubtype: "church", locality: "Nabire" }),
    "GMAHK Jemaat Pioneer Nabire"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Barimba Kuala Kapuas", entitySubtype: "church", locality: "Kapuas" }),
    "GMAHK Jemaat Barimba Kuala Kapuas"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Getsemani Lippo Cikarang", entitySubtype: "church", locality: "Cikarang" }),
    "GMAHK Jemaat Getsemani Lippo Cikarang"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Perkumpulan Kobakma", entitySubtype: "company", locality: "Wamena" }),
    "GMAHK Perkumpulan Kobakma"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Cab. SS. Eben Haezer Cileungsi", entitySubtype: "company", locality: "Cileungsi" }),
    "GMAHK Cabang SS Eben Haezer"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "GMAHK Ekklesia", entitySubtype: "church", locality: "Jakarta Selatan" }),
    "GMAHK Jemaat Ekklesia"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "BERDIKARI", entitySubtype: "church", locality: null }),
    "GMAHK Jemaat Berdikari"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "TS58", entitySubtype: "church", locality: "Malang" }),
    "GMAHK Jemaat TS58"
  );
  assert.equal(
    formatIndonesianCongregationName({ nameOfficial: "Ezra - Nehemia", entitySubtype: "church", locality: "Kupang" }),
    "GMAHK Jemaat Ezra - Nehemia"
  );
  assert.equal(
    formatIndonesianCongregationName({
      nameOfficial: "Papua Mission Church",
      entitySubtype: "church",
      locality: "Jayapura",
      parentOrg: { name: "Papua Mission", name_id: "Daerah Misi Papua" }
    }),
    "GMAHK Jemaat Daerah Misi Papua"
  );

  // Collision guard: Lewet (Tondano) vs Lewet Amurang (Amurang) in the same Conference must NOT collide
  const batch = [
    { parent_structure_id: 13412, name_official: "Lewet", entity_subtype: "church", locality_village: "Tondano", aliases: [] },
    { parent_structure_id: 13412, name_official: "Lewet Amurang", entity_subtype: "church", locality_village: "Amurang", aliases: [] },
    { parent_structure_id: 20210, name_official: "Filadelfia - Balikpapan", entity_subtype: "church", locality_village: "Balikpapan", aliases: [] },
    { parent_structure_id: 20210, name_official: "Filadelfia - Samarinda", entity_subtype: "church", locality_village: null, aliases: [] }
  ];
  applyCongregationDisplayNames(batch, new Map());
  assert.equal(batch[0].name, "GMAHK Jemaat Lewet");
  assert.equal(batch[1].name, "GMAHK Jemaat Lewet Amurang");
  assert.equal(batch[2].name, "GMAHK Jemaat Filadelfia - Balikpapan");
  assert.equal(batch[3].name, "GMAHK Jemaat Filadelfia - Samarinda");
});
