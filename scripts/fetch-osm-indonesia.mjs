import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MASTER_DIR = path.join(ROOT, "data", "master");
const OVERRIDES_DIR = path.join(ROOT, "data", "overrides");
const OUT_FILE = path.join(ROOT, "data", "countries", "ID", "osm-churches.json");

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];

// Fast indexed exact-denomination query across Indonesia bounding box (finishes in ~3-5s).
// Avoids regex scans over millions of Indonesian places of worship that time out public Overpass servers.
const OVERPASS_QUERY_DENOM = `
[out:json][timeout:45];
(
  nwr["amenity"="place_of_worship"]["denomination"="seventh_day_adventist"](-11.2,94.9,6.0,141.0);
  nwr["amenity"="place_of_worship"]["denomination"="adventist"](-11.2,94.9,6.0,141.0);
  nwr["amenity"="place_of_worship"]["denomination"="seventh-day_adventist"](-11.2,94.9,6.0,141.0);
  nwr["building"="church"]["denomination"="seventh_day_adventist"](-11.2,94.9,6.0,141.0);
);
out center tags;
`.trim();

const OVERPASS_ENDPOINTS_CLEAN = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];

const NON_ADVENTIST_PATTERN = /\b(GKI|GMIT|GKJ|GKP|GKJW|GKS|GKST|GMIM|GPM|GPIB|GPdI|GBI|GSJA|HKBP|GBKP|BNKP|Huria Kristen|Gereja Kristen Indonesia|Gereja Masehi Injili|Gereja Katolik|Paroki|Gereja Bethel|Gereja Pantekosta|Masjid|Musholla|Vihara|Pura|Klenteng)\b/i;
const ADVENTIST_NAME_HINT = /\b(GMAHK|ADVENT|ADVEN|ADVENTIST|SDA|SEVENTH[- ]?DAY)\b/i;
const FOREIGN_HINT = /\b(Singapore|Malaysia|Kuala Lumpur|Petaling Jaya|Malacca|Kota Kinabalu|Tawau|Miri|Keningau|General Santos|Dili|Timor-Leste|Sarawak|Sabah|Johor|Brunei|Pekan Beluran|Ulu Dusun|Lambir|Lubok Antu|Sri Aman|Bagan Datuk|Malangang|Toboh Baru|Jurong|Balestier|Chuan Hoe|Taman Malihah|Rituh Mawang|Pelaman Sigandar)\b/i;

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Returns true if coordinates fall near an international border zone (Malaysia, Singapore,
 * Brunei, Philippines, Timor-Leste, PNG) and therefore require exact ISO3166-1="ID" verification.
 */
function isNearInternationalBorder(lat, lng) {
  if (lng > 140.7) return true; // PNG border (141.0 E)
  if (lat > 0.7 && lng < 128.0) return true; // Malacca Strait, Singapore, Sarawak, Sabah, Brunei, Southern Philippines
  if (lat < -8.0 && lat > -9.6 && lng > 123.9 && lng < 127.6) return true; // Timor-Leste / Oecusse border
  return false;
}

function buildFieldResolver() {
  const regions = JSON.parse(fs.readFileSync(path.join(MASTER_DIR, "indonesia-regions.json"), "utf8")).regions;
  const orgOverrides = JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, "indonesia-org-names.json"), "utf8")).organizations;

  const provinceToField = new Map();
  for (const [idStr, meta] of Object.entries(orgOverrides)) {
    const sid = Number(idStr);
    if (!Array.isArray(meta.provinces)) continue;
    for (const p of meta.provinces) {
      if (!provinceToField.has(p.toLowerCase())) provinceToField.set(p.toLowerCase(), sid);
    }
  }

  function resolveFieldId(region) {
    if (!region) return 13131;
    const prov = region.province.toLowerCase();
    const name = region.name.toLowerCase();

    if (prov === "sulawesi utara") {
      if (name.includes("sangihe") || name.includes("talaud") || name.includes("sitaro")) return 13401;
      if (name.includes("bolaang") || name.includes("kotamobagu")) return 30247;
      if (name.includes("bitung") || name.includes("minahasa utara")) return 53909;
      if (name.includes("manado")) return 13400;
      return 13412;
    }
    if (prov === "sulawesi selatan") {
      if (name.includes("luwu") || name.includes("palopo") || name.includes("toraja")) return 53186;
      return 13411;
    }
    if (prov === "dki jakarta") {
      if (name.includes("jakarta barat") || name.includes("jakarta selatan")) return 180285;
      return 13132;
    }
    if (prov === "jawa barat") {
      if (name.includes("bekasi") || name.includes("depok") || name.includes("bogor") || name.includes("sukabumi")) return 13132;
      return 13137;
    }

    return provinceToField.get(prov) ?? 13131;
  }

  return (lat, lng) => {
    let best = null;
    let bestDist = Infinity;
    for (const r of regions) {
      const d = haversineMeters(lat, lng, r.latitude, r.longitude);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    const matched = bestDist <= 180_000 ? best : null;
    return {
      region_id: matched?.id ?? null,
      province: matched?.province ?? null,
      regency_city: matched?.name ?? null,
      parent_structure_id: resolveFieldId(matched)
    };
  };
}

function inferSubtype(name) {
  const lower = String(name ?? "").toLowerCase();
  if (lower.includes("cabang") || lower.includes("branch")) return "branch";
  if (lower.includes("rintisan") || lower.includes("perkumpulan") || lower.includes("company")) return "company";
  return "church";
}

async function queryOverpass(queryText, label) {
  let lastError = null;
  for (const endpoint of OVERPASS_ENDPOINTS_CLEAN) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "SabatKu-Church-Data/1.0 (https://sabatku.id)"
        },
        body: `data=${encodeURIComponent(queryText)}`
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const json = await res.json();
      if (json.remark && /timed out|runtime error/i.test(json.remark)) {
        throw new Error(`Overpass runtime error: ${json.remark}`);
      }
      return json;
    } catch (err) {
      lastError = err;
      console.warn(`Overpass endpoint failed (${endpoint}, ${label}): ${err.message}`);
    }
  }
  throw lastError ?? new Error(`All Overpass endpoints failed for ${label}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Verifies exact ISO 3166-1 country_code == "id" via OSM Nominatim (zoom=3, country-level only)
 * with polite 1.1s rate-limiting for border-zone candidates. Fast (~150ms/req) and exact.
 */
async function isCoordinateInIndonesia(lat, lng) {
  await sleep(1100);
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=3&addressdetails=1`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "SabatKu-Church-Data/1.0 (https://sabatku.id)" },
      signal: AbortSignal.timeout(12_000)
    });
    if (!res.ok) return false;
    const json = await res.json();
    return String(json?.address?.country_code ?? "").toLowerCase() === "id";
  } catch {
    return false; // Conservative: never leak unverified border-zone points into Indonesia pack
  }
}

async function main() {
  const resolveField = buildFieldResolver();
  const byKey = new Map();

  console.log("Querying exact Adventist denomination tags in Indonesia bbox...");
  const denomPayload = await queryOverpass(OVERPASS_QUERY_DENOM, "denomination");
  for (const el of denomPayload.elements ?? []) {
    byKey.set(`${el.type}:${el.id}`, el);
  }
  console.log(`Returned ${byKey.size} raw OSM elements.`);

  const candidates = [];
  let filteredOut = 0;

  for (const el of byKey.values()) {
    const lat = typeof el.lat === "number" ? el.lat : el.center?.lat;
    const lng = typeof el.lon === "number" ? el.lon : el.center?.lon;
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    if (lat < -11.2 || lat > 6.0 || lng < 94.9 || lng > 141.0) {
      filteredOut++;
      continue;
    }

    const tags = el.tags ?? {};
    const rawName = (tags.name ?? tags["name:id"] ?? tags["name:en"] ?? "").replace(/\s+/g, " ").trim();
    if (!rawName) continue;

    if (NON_ADVENTIST_PATTERN.test(rawName) && !ADVENTIST_NAME_HINT.test(rawName)) {
      filteredOut++;
      continue;
    }
    if (
      FOREIGN_HINT.test(rawName) ||
      FOREIGN_HINT.test(String(tags["addr:city"] ?? "")) ||
      FOREIGN_HINT.test(String(tags["addr:country"] ?? "")) ||
      (tags["addr:country"] && String(tags["addr:country"]).toUpperCase() !== "ID")
    ) {
      filteredOut++;
      continue;
    }

    const denom = String(tags.denomination ?? "").toLowerCase();
    if (denom === "adventist" && !ADVENTIST_NAME_HINT.test(rawName) && !/gereja|church|chapel|jemaat/i.test(rawName)) {
      filteredOut++;
      continue;
    }
    if (!ADVENTIST_NAME_HINT.test(rawName) && !denom.includes("adventist")) {
      filteredOut++;
      continue;
    }

    candidates.push({ el, lat, lng, tags, rawName });
  }

  // Exact border verification for candidates near international borders
  const borderCandidates = candidates.filter((c) => isNearInternationalBorder(c.lat, c.lng));
  console.log(`Verifying ${borderCandidates.length} border-zone candidates against exact ISO3166-1="ID" polygon...`);

  const churches = [];
  let foreignRejected = 0;

  for (const c of candidates) {
    if (isNearInternationalBorder(c.lat, c.lng)) {
      const insideId = await isCoordinateInIndonesia(c.lat, c.lng);
      if (!insideId) {
        foreignRejected++;
        continue;
      }
    }

    const geo = resolveField(c.lat, c.lng);
    if (!geo.region_id) {
      // Unmatched to any of Indonesia's 514 regencies within 180km -> skip
      foreignRejected++;
      continue;
    }

    const street = [c.tags["addr:street"], c.tags["addr:housenumber"]].filter(Boolean).join(" ").trim() || null;
    churches.push({
      osm_type: c.el.type,
      osm_id: c.el.id,
      entity_subtype: inferSubtype(c.rawName),
      name: c.rawName,
      parent_structure_id: geo.parent_structure_id,
      region_id: geo.region_id,
      province: geo.province,
      regency_city: geo.regency_city,
      district_kecamatan: c.tags["addr:subdistrict"] ?? null,
      locality_village: c.tags["addr:village"] ?? null,
      street_address: street,
      postal_code: c.tags["addr:postcode"] ?? null,
      latitude: Number(c.lat.toFixed(6)),
      longitude: Number(c.lng.toFixed(6)),
      website_url: c.tags.website ?? c.tags["contact:website"] ?? null,
      aliases: c.tags.alt_name ? [{ alias_name: c.tags.alt_name, alias_type: "local" }] : []
    });
  }

  churches.sort((a, b) => a.name.localeCompare(b.name) || a.osm_id - b.osm_id);

  const out = {
    source: "openstreetmap_overpass",
    retrieved_at: new Date().toISOString(),
    license_note: "© OpenStreetMap contributors (ODbL 1.0).",
    count: churches.length,
    filtered_out: filteredOut,
    foreign_border_rejected: foreignRejected,
    churches
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`Saved ${churches.length} verified Indonesia-only OSM Adventist churches (filtered=${filteredOut}, foreignRejected=${foreignRejected}) -> ${OUT_FILE}`);
}

main().catch((err) => {
  console.error("fetch-osm-indonesia failed:", err.message);
  process.exitCode = 1;
});
