import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { applyCongregationDisplayNames } from "./lib/congregation-name-formatter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MASTER_DIR = path.join(ROOT, "data", "master");
const ID_DIR = path.join(ROOT, "data", "countries", "ID");
const REPORTS_DIR = path.join(ROOT, "docs", "phase-2b", "reports");
const OUT_FILE = path.join(ID_DIR, "adventist-directory-congregations.json");

const INDONESIA_UNION_STRUCTURE_IDS = [13131, 13408, 1012194];
const OFFICIAL_TYPE_MAP = {
  church: { code: "CCH", subtype: "church" },
  cch: { code: "CCH", subtype: "church" },
  company: { code: "CCO", subtype: "company" },
  cco: { code: "CCO", subtype: "company" },
  group: { code: "CG", subtype: "group" },
  cg: { code: "CG", subtype: "group" },
  branch: { code: "CG", subtype: "branch" }
};

function decodeHtmlEntities(str) {
  return String(str ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html) {
  return decodeHtmlEntities(String(html ?? "").replace(/<[^>]+>/g, " "));
}

/** Detects Cloudflare Turnstile / CAPTCHA / Access Denied pages without attempting any bypass. */
export function isBlockedHtml(html, statusCode = 200) {
  const s = String(html ?? "");
  return (
    statusCode === 403 ||
    statusCode === 429 ||
    /<title[^>]*>\s*(Just a moment\.\.\.|Attention Required!)/i.test(s) ||
    /cf-turnstile|challenge-platform|verify you are human|captcha/i.test(s)
  );
}

/**
 * Parses an Adventist Organizational Directory search-results HTML page
 * (`default.aspx?CtryCode=ID&EntityType=C&PageIndex=...&page=searchresults`).
 * Supports dynamic pagination detection (Total Matches, Next/Prev links),
 * empty page detection, and HTML schema drift detection.
 */
export function parseDirectorySearchHtml(html, pageUrl = "https://www.adventistdirectory.org/") {
  if (isBlockedHtml(html)) {
    return { blocked: true, structureValid: false, totalMatches: null, hasNext: false, nextUrl: null, entries: [] };
  }

  const totalMatch =
    html.match(/Total\s+Matches\s*[:\-]?\s*[\r\n\s]*([0-9,]+)/i) ??
    html.match(/Showing\s+\d+\s*(?:to|-)\s*\d+\s+of\s+([0-9,]+)/i) ??
    html.match(/([0-9,]+)\s+matches\s+found/i);
  const totalMatches = totalMatch ? Number(totalMatch[1].replace(/,/g, "")) : null;

  const nextMatch =
    html.match(/<a[^>]+id="[^"]*lnkNextPage"[^>]+href="([^"]*PageIndex=(\d+)[^"]*)"/i) ??
    html.match(/<a[^>]+href="([^"]*PageIndex=(\d+)[^"]*)"[^>]*>[\s\r\n]*(?:Next|&gt;|&raquo;|›|»)/i) ??
    html.match(/<a[^>]+title="Next[^"]*"[^>]+href="([^"]*PageIndex=(\d+)[^"]*)"/i);
  const nextUrl = nextMatch ? new URL(decodeHtmlEntities(nextMatch[1]), pageUrl).toString() : null;
  const nextPageIndex = nextMatch ? Number(nextMatch[2]) : null;

  const entries = [];
  const rowMatches = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];

  for (const rm of rowMatches) {
    const rowHtml = rm[1];
    // Real adventistdirectory.org rows have TWO ViewEntity links: first is the congregation,
    // second (id="..._HyperLink22" inside <em>) is the parent Conference/Mission/Region (StructureId!).
    const allEntityLinks = [...rowHtml.matchAll(/<a([^>]*)href="([^"]*ViewEntity\.aspx\?EntityID=(\d+)[^"]*)"([^>]*)>([\s\S]*?)<\/a>/gi)];
    if (allEntityLinks.length === 0) continue;

    const primaryLink = allEntityLinks[0];
    const entityDetailUrl = new URL(decodeHtmlEntities(primaryLink[2]), pageUrl).toString();
    const directoryEntityId = primaryLink[3];
    const officialName = stripTags(primaryLink[5]);

    // Extract parent administrative field: supports real DOM (HyperLink22 -> ViewEntity.aspx?EntityID=<StructureId>)
    // AND legacy/alternate ViewAdmField.aspx?AdmFieldID=<Code>
    let parentStructureId = null;
    let admFieldId = null;
    let admFieldName = null;
    let admFieldUrl = null;

    const fieldLinkLegacy = rowHtml.match(/<a[^>]+href="([^"]*ViewAdmField\.aspx\?AdmFieldID=([A-Za-z0-9_-]+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
    const fieldLinkReal = allEntityLinks.find((m, idx) => idx > 0 && (/HyperLink22/i.test(m[1] + m[4]) || m[3] !== directoryEntityId));

    if (fieldLinkReal) {
      admFieldUrl = new URL(decodeHtmlEntities(fieldLinkReal[2]), pageUrl).toString();
      parentStructureId = Number(fieldLinkReal[3]);
      admFieldName = stripTags(fieldLinkReal[5]);
    } else if (fieldLinkLegacy) {
      admFieldUrl = new URL(decodeHtmlEntities(fieldLinkLegacy[1]), pageUrl).toString();
      admFieldId = fieldLinkLegacy[2].toUpperCase();
      admFieldName = stripTags(fieldLinkLegacy[3]);
    }

    const cells = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
    const cellTexts = cells.map(stripTags);

    // Extract exact ASP.NET labeled spans when present (real DOM)
    const citySpan = rowHtml.match(/<span[^>]+id="[^"]*lblCity"[^>]*>([\s\S]*?)<\/span>/i);
    const typeSpan = rowHtml.match(/<span[^>]+id="[^"]*lblTypeDesc"[^>]*>([\s\S]*?)<\/span>/i);

    let rawType = typeSpan ? stripTags(typeSpan[1]) : "Church";
    if (!typeSpan) {
      for (const t of cellTexts) {
        if (/^(Church|Company|Group|Branch|Congregation)$/i.test(t)) {
          rawType = t;
          break;
        }
      }
    }
    const typeInfo = OFFICIAL_TYPE_MAP[rawType.toLowerCase()] ?? { code: "CCH", subtype: "church" };

    // Membership count: in real DOM, td[2] is the centered member count (can be "0"!).
    // Skip td[0] because td[0] is the row sequence number ("1 ", "2 ", ...).
    let publishedMembershipCount = null;
    const candidateMemberCells = cells.length >= 4 && /^\d+$/.test(cellTexts[0]) ? cellTexts.slice(2) : cellTexts;
    for (const t of candidateMemberCells) {
      if (/^\d{1,5}(,\d{3})*$/.test(t) && t !== directoryEntityId) {
        publishedMembershipCount = Number(t.replace(/,/g, ""));
        break;
      }
    }

    // Website link (external http/https link not pointing to adventistdirectory.org)
    let websiteUrl = null;
    const extLinks = [...rowHtml.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"/gi)];
    for (const el of extLinks) {
      const candidate = decodeHtmlEntities(el[1]);
      if (!/adventistdirectory\.org/i.test(candidate)) {
        websiteUrl = candidate;
        break;
      }
    }

    // Locality: prefer exact _lblCity span (trimming trailing comma), fallback to heuristic cell
    let locality = citySpan ? stripTags(citySpan[1]).replace(/,\s*$/, "").trim() || null : null;
    if (!locality && !citySpan) {
      for (const t of cellTexts) {
        if (!t || t === officialName || t === admFieldName || t === rawType) continue;
        if (/^(Indonesia|ID)$/i.test(t) || /^\d{1,5}(,\d{3})*$/.test(t)) continue;
        if (/^https?:\/\//i.test(t) || /^website$/i.test(t)) continue;
        locality = t;
        break;
      }
    }

    entries.push({
      directory_entity_id: directoryEntityId,
      name_official: officialName,
      entity_type_raw: rawType,
      orgmast_type_code: typeInfo.code,
      entity_subtype: typeInfo.subtype,
      entity_detail_url: entityDetailUrl,
      parent_structure_id: Number.isFinite(parentStructureId) ? parentStructureId : null,
      adm_field_id: admFieldId,
      adm_field_name: admFieldName,
      adm_field_url: admFieldUrl,
      country_code: "ID",
      locality,
      website_url: websiteUrl,
      published_membership_count: publishedMembershipCount,
      source_url: pageUrl
    });
  }

  const structureValid = entries.length > 0 || totalMatches === 0 || /no\s+records|no\s+matches|0\s+matches/i.test(html);
  return {
    blocked: false,
    structureValid,
    totalMatches,
    hasNext: Boolean(nextUrl),
    nextUrl,
    nextPageIndex,
    entries
  };
}

function normalizeMatchText(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/\b(gmahk|jemaat|gereja|masehi|advent|hari|ketujuh|seventh-day|adventist|church|company|group|sda)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Stage D & E Reconciliation Engine:
 * - Resolves AdmFieldID / org name strictly against OrgMast organizations.json (never guessing by province).
 * - Deduplicates by Directory EntityID.
 * - Preserves existing canonical entity_ids (e.g. Sogokmo -> ent:id:irjm:sogokmo + external_id 149019).
 * - Reconciles non-destructively against OSM building candidates (attaching GPS + building_osm_id when high-confidence).
 */
export function reconcileCongregations({
  rawRecords,
  organizations,
  existingCurated = [],
  osmChurches = [],
  retrievedAt = new Date().toISOString()
}) {
  const orgByCode = new Map();
  const orgByName = new Map();
  const orgByStructureId = new Map();

  for (const o of organizations) {
    orgByStructureId.set(o.structure_id, o);
    if (o.orgmast_code) {
      const codeKey = o.orgmast_code.toUpperCase();
      // Prefer active level-3 Indonesia fields when code collides globally
      const existing = orgByCode.get(codeKey);
      const isId = Array.isArray(o.territory_ids) && o.territory_ids.includes("ID");
      if (!existing || isId || (o.tree_path && /\|(13131|13408|1012194)\|/.test(o.tree_path))) {
        orgByCode.set(codeKey, o);
      }
    }
    if (o.name) orgByName.set(o.name.toLowerCase(), o);
  }

  // Index existing curated churches by directory ID and by (parent_structure_id + normalized name)
  const curatedByDirId = new Map();
  const curatedByOrgAndName = new Map();
  for (const c of existingCurated) {
    const dirExt = (c.external_ids ?? []).find((x) => x.source_system === "adventist_directory_id");
    if (dirExt) curatedByDirId.set(String(dirExt.external_id), c);
    const key = `${c.parent_structure_id}|${normalizeMatchText(c.name_official ?? c.name)}`;
    curatedByOrgAndName.set(key, c);
  }

  const seenDirIds = new Map();
  const duplicates = [];
  const unresolvedOrgs = [];
  const osmMatches = [];
  const mergedCuratedIds = new Set();
  const reconciled = [];
  const usedOsmIds = new Set();

  for (const r of rawRecords) {
    const dirId = r.directory_entity_id ? String(r.directory_entity_id).trim() : null;
    if (dirId && seenDirIds.has(dirId)) {
      duplicates.push({
        reason: "duplicate_directory_entity_id",
        directory_entity_id: dirId,
        kept_name: seenDirIds.get(dirId),
        dropped_name: r.name_official
      });
      continue;
    }

    // Stage D: Resolve organization strictly via numeric StructureId -> AdmFieldID -> official org name
    let parentOrg = Number.isFinite(r.parent_structure_id) ? orgByStructureId.get(r.parent_structure_id) : null;
    if (!parentOrg && r.adm_field_id) {
      parentOrg = orgByCode.get(String(r.adm_field_id).toUpperCase()) ?? null;
    }
    if (!parentOrg && r.adm_field_name) {
      parentOrg = orgByName.get(String(r.adm_field_name).toLowerCase()) ?? null;
    }
    if (!parentOrg) {
      unresolvedOrgs.push({
        directory_entity_id: dirId,
        name_official: r.name_official,
        adm_field_id: r.adm_field_id ?? null,
        adm_field_name: r.adm_field_name ?? null
      });
      continue;
    }

    if (dirId) seenDirIds.set(dirId, r.name_official);

    // Stage E: Preserve existing curated entity_id (e.g. Sogokmo -> ent:id:irjm:sogokmo)
    const normName = normalizeMatchText(r.name_official);
    const matchedCurated =
      (dirId ? curatedByDirId.get(dirId) : null) ??
      curatedByOrgAndName.get(`${parentOrg.structure_id}|${normName}`) ??
      null;

    if (matchedCurated) mergedCuratedIds.add(matchedCurated.entity_id);

    const canonicalId =
      matchedCurated?.entity_id ??
      (dirId ? `adir:${dirId}` : `ent:id:${parentOrg.orgmast_code.toLowerCase()}:${crypto.createHash("sha1").update(`${parentOrg.structure_id}|${r.name_official}|${r.locality ?? ""}`).digest("hex").slice(0, 10)}`);

    // Non-destructive OSM geographic enrichment: match only within SAME parent_structure_id AND exact normalized name (>=4 chars)
    let matchedOsm = null;
    if (normName.length >= 4) {
      matchedOsm = osmChurches.find((o) => {
        if (usedOsmIds.has(`${o.osm_type}/${o.osm_id}`)) return false;
        if (o.parent_structure_id !== parentOrg.structure_id) return false;
        return normalizeMatchText(o.name) === normName;
      }) ?? null;
    }
    if (matchedOsm) {
      usedOsmIds.add(`${matchedOsm.osm_type}/${matchedOsm.osm_id}`);
      osmMatches.push({
        entity_id: canonicalId,
        name_official: r.name_official,
        osm_id: `${matchedOsm.osm_type}/${matchedOsm.osm_id}`,
        osm_name: matchedOsm.name,
        latitude: matchedOsm.latitude,
        longitude: matchedOsm.longitude
      });
    }

    const typeInfo = OFFICIAL_TYPE_MAP[String(r.orgmast_type_code ?? r.entity_type_raw ?? "CCH").toLowerCase()] ?? {
      code: "CCH",
      subtype: "church"
    };

    const aliases = [...(matchedCurated?.aliases ?? [])];

    const externalIds = [...(matchedCurated?.external_ids ?? [])];
    if (dirId && !externalIds.some((x) => x.source_system === "adventist_directory_id")) {
      externalIds.push({ source_system: "adventist_directory_id", external_id: dirId });
    }
    if (matchedOsm) {
      externalIds.push({ source_system: "osm_building_id", external_id: `${matchedOsm.osm_type}/${matchedOsm.osm_id}` });
    }

    const ancestors = parentOrg.tree_path.split("|").map(Number).filter((n) => Number.isFinite(n) && n > 0);
    reconciled.push({
      entity_id: canonicalId,
      entity_category: "church",
      entity_subtype: typeInfo.subtype,
      orgmast_type_code: typeInfo.code,
      name: matchedCurated?.name ?? r.name_official,
      name_official: r.name_official,
      parent_structure_id: parentOrg.structure_id,
      parent_org_id: parentOrg.org_id,
      union_org_id: ancestors[2] ? `org:${ancestors[2]}` : null,
      division_org_id: ancestors[1] ? `org:${ancestors[1]}` : "org:13370",
      country_id: "ID",
      region_id: matchedCurated?.region_id ?? matchedOsm?.region_id ?? null,
      province: matchedCurated?.province ?? matchedOsm?.province ?? null,
      regency_city: matchedCurated?.regency_city ?? matchedOsm?.regency_city ?? null,
      district_kecamatan: matchedCurated?.district_kecamatan ?? matchedOsm?.district_kecamatan ?? null,
      locality_village: r.locality ?? matchedCurated?.locality_village ?? matchedOsm?.locality_village ?? null,
      street_address: matchedCurated?.street_address ?? matchedOsm?.street_address ?? null,
      postal_code: matchedCurated?.postal_code ?? matchedOsm?.postal_code ?? null,
      latitude: matchedCurated?.latitude ?? matchedOsm?.latitude ?? null,
      longitude: matchedCurated?.longitude ?? matchedOsm?.longitude ?? null,
      coord_precision: matchedCurated?.latitude != null ? matchedCurated.coord_precision : (matchedOsm ? "exact_building" : "none"),
      website_url: r.website_url ?? matchedCurated?.website_url ?? matchedOsm?.website_url ?? null,
      directory_url: r.entity_detail_url ?? (dirId ? `https://www.adventistdirectory.org/ViewEntity.aspx?EntityID=${dirId}` : null),
      published_membership_count: r.published_membership_count ?? matchedCurated?.published_membership_count ?? null,
      membership_period: r.published_membership_count != null ? `directory_snapshot_${retrievedAt.slice(0, 10)}` : (matchedCurated?.membership_period ?? null),
      building_osm_id: matchedOsm ? `${matchedOsm.osm_type}/${matchedOsm.osm_id}` : null,
      verification_status: "official",
      primary_source: "adventist_directory",
      source_url: r.source_url ?? r.entity_detail_url ?? "https://www.adventistdirectory.org/",
      retrieved_at: retrievedAt,
      external_ids: externalIds,
      aliases
    });
  }

  applyCongregationDisplayNames(reconciled, orgByStructureId);

  // Coverage summary by Union and Field
  const byUnion = {};
  const byField = {};
  const bySubtype = {};
  for (const e of reconciled) {
    byUnion[e.union_org_id ?? "UNKNOWN"] = (byUnion[e.union_org_id ?? "UNKNOWN"] ?? 0) + 1;
    byField[e.parent_org_id] = (byField[e.parent_org_id] ?? 0) + 1;
    bySubtype[e.entity_subtype] = (bySubtype[e.entity_subtype] ?? 0) + 1;
  }

  return {
    reconciled,
    mergedCuratedIds: [...mergedCuratedIds],
    matchedOsmIds: [...usedOsmIds],
    duplicates,
    unresolvedOrgs,
    osmMatches,
    stats: {
      raw_input_count: rawRecords.length,
      unique_reconciled_count: reconciled.length,
      duplicate_count: duplicates.length,
      unresolved_org_count: unresolvedOrgs.length,
      osm_enriched_count: osmMatches.length,
      by_subtype: bySubtype,
      by_union: byUnion,
      by_field: byField
    }
  };
}

/** Polite sequential fetcher for authenticated OrgMast API (`ORGMAST_API_TOKEN`) once ASTR permission is granted. */
async function fetchFromAuthenticatedOrgMastApi(token) {
  const allItems = [];
  const pageSize = 200;
  for (const unionId of INDONESIA_UNION_STRUCTURE_IDS) {
    let skip = 0;
    while (true) {
      const url = `https://orgmast.adventist.info/api/orgmast/entity-lookup?BaseOrgUnitId=${unionId}&EntityTypeFilter=C&YbOnly=false&SkipCount=${skip}&MaxResultCount=${pageSize}`;
      const res = await fetch(url, {
        headers: {
          "User-Agent": "SabatKu-Church-Data/1.0 (https://sabatku.id)",
          Authorization: `Bearer ${token}`
        },
        signal: AbortSignal.timeout(30_000)
      });
      if (!res.ok) throw new Error(`OrgMast API returned HTTP ${res.status} for union ${unionId}`);
      const json = await res.json();
      const items = Array.isArray(json.items) ? json.items : [];
      for (const it of items) {
        if (it.visibleState !== 1 || it.activeState !== 1) continue;
        allItems.push({
          directory_entity_id: String(it.id),
          name_official: it.entityName,
          orgmast_type_code: it.entityTypeCode,
          entity_type_raw: it.entityTypeCode,
          adm_field_id: it.orgUnitCode,
          adm_field_name: it.orgUnitName,
          locality: null,
          website_url: null,
          published_membership_count: null,
          source_url: url
        });
      }
      if (items.length < pageSize || allItems.length >= (json.totalCount ?? 0)) break;
      skip += pageSize;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  return allItems;
}

async function runCli() {
  const args = process.argv.slice(2);
  const orgs = JSON.parse(fs.readFileSync(path.join(MASTER_DIR, "organizations.json"), "utf8")).organizations;
  const curated = JSON.parse(fs.readFileSync(path.join(ID_DIR, "curated-churches.json"), "utf8")).churches;
  const osm = JSON.parse(fs.readFileSync(path.join(ID_DIR, "osm-churches.json"), "utf8")).churches;

  if (args.includes("--check-access")) {
    const probes = [
      { id: "adventistdirectory_page0", url: "https://www.adventistdirectory.org/default.aspx?CtryCode=ID&EntityType=C&PageIndex=0&StateProv=&page=searchresults" },
      { id: "orgmast_entity_149019", url: "https://orgmast.adventist.info/api/orgmast/entity-lookup/149019" },
      { id: "orgmast_entity_types", url: "https://orgmast.adventist.info/api/orgmast/lookups/entity-types" }
    ];
    for (const p of probes) {
      const res = await fetch(p.url, { headers: { "User-Agent": "SabatKu-Church-Data/1.0 (https://sabatku.id)" } });
      const body = await res.text();
      console.log(p.id, "->", res.status, isBlockedHtml(body, res.status) ? "BLOCKED (Cloudflare/403)" : "OK");
    }
    return;
  }

  let rawRecords = [];
  let sourceMode = null;

  const htmlDirIdx = args.indexOf("--from-html-dir");
  const jsonIdx = args.indexOf("--from-json");
  if (htmlDirIdx !== -1 && args[htmlDirIdx + 1]) {
    sourceMode = "authorized_html_archive";
    const dir = args[htmlDirIdx + 1];
    const files = fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f)).sort();
    const seenPageHashes = new Set();
    let expectedTotal = null;
    for (const f of files) {
      const html = fs.readFileSync(path.join(dir, f), "utf8");
      const hash = crypto.createHash("sha256").update(html).digest("hex");
      if (seenPageHashes.has(hash)) {
        console.warn(`Skipping duplicate HTML page: ${f}`);
        continue;
      }
      seenPageHashes.add(hash);
      const parsed = parseDirectorySearchHtml(html, `https://www.adventistdirectory.org/${f}`);
      if (parsed.blocked) throw new Error(`HTML file ${f} contains Cloudflare/CAPTCHA block page`);
      if (!parsed.structureValid) throw new Error(`HTML schema drift detected in ${f}`);
      if (parsed.totalMatches !== null && expectedTotal === null) expectedTotal = parsed.totalMatches;
      rawRecords.push(...parsed.entries);
    }
    console.log(`Parsed ${rawRecords.length} rows from ${seenPageHashes.size} HTML pages (expectedTotal=${expectedTotal}).`);
  } else if (jsonIdx !== -1 && args[jsonIdx + 1]) {
    sourceMode = "authorized_json_export";
    const loaded = JSON.parse(fs.readFileSync(args[jsonIdx + 1], "utf8"));
    rawRecords = Array.isArray(loaded) ? loaded : (loaded.congregations ?? loaded.items ?? []);
  } else if (args.includes("--from-orgmast-api")) {
    const token = process.env.ORGMAST_API_TOKEN;
    if (!token) {
      console.error("BLOCKED: ORGMAST_API_TOKEN is not set. Official ASTR credentials are required for offSrc=ACMS congregations.");
      process.exitCode = 2;
      return;
    }
    sourceMode = "orgmast_authenticated_api";
    rawRecords = await fetchFromAuthenticatedOrgMastApi(token);
  } else {
    console.log("Usage:");
    console.log("  node scripts/import-adventist-directory.mjs --check-access");
    console.log("  node scripts/import-adventist-directory.mjs --from-html-dir <dir>");
    console.log("  node scripts/import-adventist-directory.mjs --from-json <file>");
    console.log("  ORGMAST_API_TOKEN=<token> node scripts/import-adventist-directory.mjs --from-orgmast-api");
    return;
  }

  const nowIso = new Date().toISOString();
  const result = reconcileCongregations({
    rawRecords,
    organizations: orgs,
    existingCurated: curated,
    osmChurches: osm,
    retrievedAt: nowIso
  });

  fs.writeFileSync(
    OUT_FILE,
    JSON.stringify({
      source: "adventist_organizational_directory",
      status: "ACQUIRED",
      acquisition_mode: sourceMode,
      retrieved_at: nowIso,
      license_note: "Official Seventh-day Adventist Organizational Directory (GC ASTR).",
      count: result.reconciled.length,
      stats: result.stats,
      congregations: result.reconciled
    }, null, 2) + "\n",
    "utf8"
  );

  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(REPORTS_DIR, "duplicate-conflict-report.json"),
    JSON.stringify({
      generated_at: nowIso,
      duplicate_count: result.duplicates.length,
      unresolved_org_count: result.unresolvedOrgs.length,
      duplicates: result.duplicates,
      unresolved_orgs: result.unresolvedOrgs,
      osm_matches: result.osmMatches
    }, null, 2) + "\n",
    "utf8"
  );
  console.log("Reconciliation complete:", result.stats);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error("import-adventist-directory failed:", err.message);
    process.exitCode = 1;
  });
}
