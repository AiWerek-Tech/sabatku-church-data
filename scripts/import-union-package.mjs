import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyCongregationDisplayNames } from "./lib/congregation-name-formatter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MASTER_DIR = path.join(ROOT, "data", "master");
const OVERRIDES_DIR = path.join(ROOT, "data", "overrides");
const ID_DIR = path.join(ROOT, "data", "countries", "ID");
const REPORTS_DIR = path.join(ROOT, "docs", "phase-2b", "reports");

const UNION_DATA_BASE = process.env.SABATKU_UNION_DATA_DIR ?? path.join(ROOT, "sources", "raw", "unions");
const DEFAULT_UNION_INPUTS = [
  path.join(UNION_DATA_BASE, "EIUC", "EIUC_1230.json"),
  path.join(UNION_DATA_BASE, "WIUM", "lengkap", "WIUM_722_Lengkap.json"),
  path.join(UNION_DATA_BASE, "WEIN", "WEIN_646.json")
];
const OUT_CONGREGATIONS = path.join(ID_DIR, "adventist-directory-congregations.json");
const OUT_YB_ENRICHMENT = path.join(ID_DIR, "yearbook-enrichment.json");
const OUT_EXTRA_SCHOOLS = path.join(ID_DIR, "directory-extra-schools.json");
const OUT_EXTRA_INSTITUTIONS = path.join(ID_DIR, "directory-extra-institutions.json");
const OUT_ORG_ENRICHMENT = path.join(ID_DIR, "organization-enrichment.json");

const INSTITUTION_CATEGORIES = new Set([
  "Pendidikan",
  "Medis dan penerbangan",
  "Medis",
  "Media",
  "Penerbitan",
  "Lainnya"
]);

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

function normalizeMatchText(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/\b(gmahk|jemaat|gereja|masehi|advent|hari|ketujuh|ketuju|masihi|seventh-day|adventist|church|company|group|sda)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractPostalCode(alamat) {
  if (!alamat) return null;
  const m = String(alamat).match(/\b(\d{5})\b/);
  return m ? m[1] : null;
}

function parseLocalityFromLokasi(lokasi) {
  const s = cleanStr(lokasi);
  if (!s) return null;
  return s.replace(/,?\s*Indonesia$/i, "").trim() || null;
}

function mapCoordPrecision(lat, lng, statusPeta) {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return "none";
  }
  if (lat === 0 && lng === 0) return "none";
  if (statusPeta === "Titik bersama") return "directory_shared";
  return "directory_single";
}

function isValidIndonesiaCoord(lat, lng) {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0) &&
    lat >= -11.5 &&
    lat <= 6.5 &&
    lng >= 94.5 &&
    lng <= 141.5
  );
}

function inferSchoolLevelFromJenis(jenis, nama) {
  const s = `${jenis ?? ""} ${nama ?? ""}`.toUpperCase();
  if (s.includes("PRIMARY") || s.includes("ELEMENTARY") || /\bSD\b/.test(s)) return { level: "SD", subtype: "sd", boarding: 0 };
  if (s.includes("PARTIAL SECONDARY") || /\bSMP\b|JUNIOR HIGH/.test(s)) return { level: "SMP", subtype: "smp", boarding: 0 };
  if (s.includes("BOARDING") || /\bSLA\b/.test(s)) return { level: "SMA", subtype: "academy_boarding", boarding: 1 };
  if (s.includes("COLLEGE") || s.includes("UNIVERSITY") || s.includes("UNIVERSITAS")) return { level: "PT", subtype: "pt", boarding: 1 };
  return { level: "SMA", subtype: "sma", boarding: 0 };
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
    return { label: "Ibadah", schedule: line, source: "adventist_directory" };
  });
}

function formatIsoDate(dateStr, fallbackIso) {
  if (!dateStr) return fallbackIso;
  const parsed = Date.parse(dateStr);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  return fallbackIso;
}

/**
 * Matches an EIUC entity's locality/address/coords to one of Indonesia's 514 regencies
 * WITHOUT crossing outside the entity's known conference/mission province territory.
 */
function buildRegionMatcher() {
  const regions = readJson(path.join(MASTER_DIR, "indonesia-regions.json")).regions;
  const orgMeta = readJson(path.join(OVERRIDES_DIR, "indonesia-org-names.json")).organizations;

  const byProv = new Map();
  for (const r of regions) {
    const p = r.province.toLowerCase();
    if (!byProv.has(p)) byProv.set(p, []);
    byProv.get(p).push(r);
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  const LOCALITY_ALIASES = {
    wamena: "Kabupaten Jayawijaya",
    sentani: "Kabupaten Jayapura",
    serui: "Kabupaten Kepulauan Yapen",
    waropen: "Kabupaten Waropen",
    mamberamo: "Kabupaten Mamberamo Raya",
    tahuna: "Kabupaten Kepulauan Sangihe",
    airmadidi: "Kabupaten Minahasa Utara",
    kauditan: "Kabupaten Minahasa Utara",
    likupang: "Kabupaten Minahasa Utara",
    dimembe: "Kabupaten Minahasa Utara",
    wori: "Kabupaten Minahasa Utara",
    talawaan: "Kabupaten Minahasa Utara",
    langowan: "Kabupaten Minahasa",
    sonder: "Kabupaten Minahasa",
    tondano: "Kabupaten Minahasa",
    tumpaan: "Kabupaten Minahasa Selatan",
    amurang: "Kabupaten Minahasa Selatan",
    motoling: "Kabupaten Minahasa Selatan",
    sinonsayang: "Kabupaten Minahasa Selatan",
    ratahan: "Kabupaten Minahasa Tenggara",
    tombatu: "Kabupaten Minahasa Tenggara",
    belang: "Kabupaten Minahasa Tenggara",
    imandi: "Kabupaten Bolaang Mongondow",
    dumoga: "Kabupaten Bolaang Mongondow",
    lolayan: "Kabupaten Bolaang Mongondow",
    masohi: "Kabupaten Maluku Tengah",
    namlea: "Kabupaten Buru",
    buru: "Kabupaten Buru",
    saumlaki: "Kabupaten Kepulauan Tanimbar",
    tobelo: "Kabupaten Halmahera Utara",
    akediri: "Kabupaten Halmahera Barat",
    jailolo: "Kabupaten Halmahera Barat",
    daruba: "Kabupaten Pulau Morotai",
    dekai: "Kabupaten Yahukimo",
    timika: "Kabupaten Mimika",
    kuala_kencana: "Kabupaten Mimika",
    biak: "Kabupaten Biak Numfor",
    sorido: "Kabupaten Biak Numfor",
    sausapor: "Kabupaten Tambrauw",
    kaimana: "Kabupaten Kaimana",
    fakfak: "Kabupaten Fakfak",
    bintuni: "Kabupaten Teluk Bintuni",
    wasior: "Kabupaten Teluk Wondama",
    luwuk: "Kabupaten Banggai",
    tentena: "Kabupaten Poso",
    ampana: "Kabupaten Tojo Una-Una",
    rantepao: "Kabupaten Toraja Utara",
    makale: "Kabupaten Tana Toraja",
    masamba: "Kabupaten Luwu Utara",
    malili: "Kabupaten Luwu Timur",
    soroako: "Kabupaten Luwu Timur",
    // WIUM / CIUM (Jawa, Bali, NT, Kalimantan)
    jakarta_pusat: "Kota Adm. Jakarta Pusat",
    jakarta_utara: "Kota Adm. Jakarta Utara",
    jakarta_timur: "Kota Adm. Jakarta Timur",
    jakarta_barat: "Kota Adm. Jakarta Barat",
    jakarta_selatan: "Kota Adm. Jakarta Selatan",
    bekasi: "Kota Bekasi",
    depok: "Kota Depok",
    bogor: "Kota Bogor",
    sukabumi: "Kota Sukabumi",
    bandung: "Kota Bandung",
    cimahi: "Kota Cimahi",
    cirebon: "Kota Cirebon",
    semarang: "Kota Semarang",
    surakarta: "Kota Surakarta",
    solo: "Kota Surakarta",
    salatiga: "Kota Salatiga",
    yogyakarta: "Kota Yogyakarta",
    jogja: "Kota Yogyakarta",
    surabaya: "Kota Surabaya",
    sidoarjo: "Kabupaten Sidoarjo",
    malang: "Kota Malang",
    purwodadi: "Kabupaten Pasuruan",
    denpasar: "Kota Denpasar",
    mataram: "Kota Mataram",
    kupang: "Kota Kupang",
    naibonat: "Kabupaten Kupang",
    ponain: "Kabupaten Kupang",
    kalabahi: "Kabupaten Alor",
    atambua: "Kabupaten Belu",
    kefamenanu: "Kabupaten Timor Tengah Utara",
    soe: "Kabupaten Timor Tengah Selatan",
    waingapu: "Kabupaten Sumba Timur",
    maumere: "Kabupaten Sikka",
    ende: "Kabupaten Ende",
    ruteng: "Kabupaten Manggarai",
    larantuka: "Kabupaten Flores Timur",
    balikpapan: "Kota Balikpapan",
    samarinda: "Kota Samarinda",
    bontang: "Kota Bontang",
    tarakan: "Kota Tarakan",
    tanjung_selor: "Kabupaten Bulungan",
    banjarmasin: "Kota Banjarmasin",
    banjarbaru: "Kota Banjarbaru",
    palangkaraya: "Kota Palangka Raya",
    palangka_raya: "Kota Palangka Raya",
    tamiang_layang: "Kabupaten Barito Timur",
    pontianak: "Kota Pontianak",
    singkawang: "Kota Singkawang",
    ngabang: "Kabupaten Landak",
    tayan: "Kabupaten Sanggau",
    sanggau: "Kabupaten Sanggau",
    sintang: "Kabupaten Sintang",
    ketapang: "Kabupaten Ketapang",
    putussibau: "Kabupaten Kapuas Hulu",
    mempawah: "Kabupaten Mempawah",
    // WEIN / WIUM-UIKB (Sumatera & Jakarta-Banten)
    toba_samosir: "Kabupaten Toba",
    balige: "Kabupaten Toba",
    pematang_siantar: "Kota Pematangsiantar",
    pematangsiantar: "Kota Pematangsiantar",
    kabanjahe: "Kabupaten Karo",
    berastagi: "Kabupaten Karo",
    sidikalang: "Kabupaten Dairi",
    tarutung: "Kabupaten Tapanuli Utara",
    siborongborong: "Kabupaten Tapanuli Utara",
    kisaran: "Kabupaten Asahan",
    rantauprapat: "Kabupaten Labuhanbatu",
    rantau_prapat: "Kabupaten Labuhanbatu",
    padang_sidempuan: "Kota Padang Sidempuan",
    padangsidimpuan: "Kota Padang Sidempuan",
    gunungsitoli: "Kota Gunungsitoli",
    medan: "Kota Medan",
    binjai: "Kota Binjai",
    sibolga: "Kota Sibolga",
    tebing_tinggi: "Kota Tebing Tinggi",
    batu_aji: "Kota Batam",
    batam: "Kota Batam",
    tanjungpinang: "Kota Tanjung Pinang",
    tanjung_pinang: "Kota Tanjung Pinang",
    duri: "Kabupaten Bengkalis",
    pekanbaru: "Kota Pekanbaru",
    dumai: "Kota Dumai",
    padang: "Kota Padang",
    bukittinggi: "Kota Bukittinggi",
    jambi: "Kota Jambi",
    palembang: "Kota Palembang",
    lubuklinggau: "Kota Lubuk Linggau",
    lubuk_linggau: "Kota Lubuk Linggau",
    bandar_lampung: "Kota Bandar Lampung",
    kotabumi: "Kabupaten Lampung Utara",
    metro: "Kota Metro",
    bengkulu: "Kota Bengkulu",
    pangkalpinang: "Kota Pangkal Pinang",
    pangkal_pinang: "Kota Pangkal Pinang",
    mentok: "Kabupaten Bangka Barat",
    muntok: "Kabupaten Bangka Barat",
    tangerang_selatan: "Kota Tangerang Selatan",
    tangerang: "Kota Tangerang",
    cilegon: "Kota Cilegon",
    serang: "Kota Serang",
    rangkasbitung: "Kabupaten Lebak"
  };

  return (parentStructureId, localityRaw, alamatRaw, lat, lng, coordPrecision) => {
    const meta = orgMeta[String(parentStructureId)] ?? {};
    const allowedProvinces = (meta.provinces ?? []).map((p) => p.toLowerCase());
    const extraRegencyNames = new Set((meta.extra_regencies ?? []).map((n) => n.toLowerCase()));
    const pool = allowedProvinces.length > 0
      ? [
          ...allowedProvinces.flatMap((p) => byProv.get(p) ?? []),
          ...regions.filter((r) => extraRegencyNames.has(r.name.toLowerCase()))
        ]
      : regions;

    const searchText = `${localityRaw ?? ""} ${alamatRaw ?? ""}`.toLowerCase();

    // 1. Explicit alias check inside search text
    for (const [kw, targetName] of Object.entries(LOCALITY_ALIASES)) {
      const needle = kw.replace(/_/g, " ");
      if (searchText.includes(needle)) {
        const hit = pool.find((r) => r.name.toLowerCase() === targetName.toLowerCase());
        if (hit) return hit;
      }
    }

    // 2. Direct Kota/Kabupaten name match in locality or address
    if (searchText.trim().length >= 3) {
      let bestTextHit = null;
      let bestLen = 0;
      for (const r of pool) {
        const bare = r.name.replace(/^(Kabupaten|Kota)\s+/i, "").toLowerCase();
        if (bare.length >= 4 && searchText.includes(bare) && bare.length > bestLen) {
          bestTextHit = r;
          bestLen = bare.length;
        }
      }
      if (bestTextHit) return bestTextHit;
    }

    // 3. Nearest coordinate fallback ONLY if inside allowed province territory & within 120km
    if (coordPrecision !== "none" && isValidIndonesiaCoord(lat, lng)) {
      let best = null;
      let bestDist = Infinity;
      for (const r of pool) {
        const d = haversineMeters(lat, lng, r.latitude, r.longitude);
        if (d < bestDist) {
          bestDist = d;
          best = r;
        }
      }
      if (best && bestDist <= 120_000) return best;
    }

    return null;
  };
}

function main() {
  const args = process.argv.slice(2);
  const inputsIdx = args.indexOf("--inputs");
  const singleIdx = args.indexOf("--input");
  let inputPaths;
  if (inputsIdx !== -1 && args[inputsIdx + 1]) {
    inputPaths = args[inputsIdx + 1].split(",").map((s) => s.trim()).filter(Boolean);
  } else if (singleIdx !== -1 && args[singleIdx + 1]) {
    inputPaths = [args[singleIdx + 1]];
  } else {
    inputPaths = DEFAULT_UNION_INPUTS.filter((p) => fs.existsSync(p));
  }

  if (inputPaths.length === 0) {
    throw new Error("No union package JSON files found.");
  }
  for (const p of inputPaths) {
    if (!fs.existsSync(p)) throw new Error(`Input file not found: ${p}`);
  }

  const orgs = readJson(path.join(MASTER_DIR, "organizations.json")).organizations;
  const yb = readJson(path.join(ID_DIR, "yearbook-institutions.json")).entities;
  const curated = readJson(path.join(ID_DIR, "curated-churches.json")).churches;
  const osm = readJson(path.join(ID_DIR, "osm-churches.json")).churches;

  const orgByStructureId = new Map(orgs.map((o) => [o.structure_id, o]));
  const ybByCode = new Map();
  for (const e of yb) {
    const code = e.external_ids?.find((x) => x.source_system === "orgmast_code")?.external_id;
    if (code) ybByCode.set(code, e);
  }

  const curatedByDirId = new Map();
  const curatedByOrgAndName = new Map();
  for (const c of curated) {
    const dirExt = (c.external_ids ?? []).find((x) => x.source_system === "adventist_directory_id");
    if (dirExt) curatedByDirId.set(String(dirExt.external_id), c);
    curatedByOrgAndName.set(`${c.parent_structure_id}|${normalizeMatchText(c.name_official ?? c.name)}`, c);
  }

  const resolveRegion = buildRegionMatcher();
  const nowIso = new Date().toISOString();

  const congregations = [];
  const orgEnrichments = [];
  const ybEnrichments = {};
  const extraSchools = [];
  const extraInstitutions = [];
  const osmEnrichedMatches = [];
  const usedOsmIds = new Set();
  const seenIds = new Set();
  const unresolvedOrgs = [];
  const invalidCoordsRejected = [];
  const piiStrippedCount = { phone: 0, email: 0 };
  const loadedUnions = [];
  const perUnionStats = {};
  let latestSnapshotDate = "2026-12-12";
  let totalInputRecords = 0;

  for (const inputPath of inputPaths) {
    const pkg = readJson(inputPath);
    const unionCode = String(pkg.kode ?? "UNKNOWN").toUpperCase();
    const snapshotDate = pkg.tanggal ?? nowIso.slice(0, 10);
    if (snapshotDate > latestSnapshotDate) latestSnapshotDate = snapshotDate;
    loadedUnions.push(unionCode);
    totalInputRecords += pkg.entitas.length;

    const uStat = {
      input_file: path.basename(inputPath),
      snapshot_date: snapshotDate,
      total_records: pkg.entitas.length,
      verified_profiles: 0,
      pending_profiles: 0,
      congregations: 0,
      churches_cch: 0,
      companies_cco: 0
    };
    perUnionStats[unionCode] = uStat;

    for (const rec of pkg.entitas) {
      const dirId = String(rec.id).trim();
      if (seenIds.has(dirId)) {
        continue; // Idempotent across overlapping union lists
      }
      seenIds.add(dirId);

      const detail = rec.detail ?? {};
      const isProfileVerified = detail.status === "Terverifikasi";
      if (isProfileVerified) uStat.verified_profiles++;
      else uStat.pending_profiles++;

      const lat = isValidIndonesiaCoord(detail.latitude, detail.longitude) ? Number(detail.latitude.toFixed(6)) : null;
      const lng = isValidIndonesiaCoord(detail.latitude, detail.longitude) ? Number(detail.longitude.toFixed(6)) : null;
      if (detail.latitude != null && lat === null) {
        invalidCoordsRejected.push({ union: unionCode, id: dirId, nama: rec.nama, lat: detail.latitude, lon: detail.longitude });
      }

      const coordPrecision = mapCoordPrecision(lat, lng, detail.status_peta);
      const sharedCount = lat === null ? 0 : (Number.isFinite(detail.jumlah_entitas_pada_titik) ? detail.jumlah_entitas_pada_titik : 1);
      const streetAddress = cleanMultiline(detail.alamat);
      const postalCode = extractPostalCode(detail.alamat);
      const locality = parseLocalityFromLokasi(rec.lokasi);
      const websiteUrl = cleanStr(rec.website ?? detail.website);
      const lastVerifiedAt = formatIsoDate(detail.updated, `${snapshotDate}T00:00:00.000Z`);

      // 1. Administrative Organizations (Uni & Wilayah)
      if (rec.kategori === "Uni" || rec.kategori === "Wilayah") {
        const sid = Number(dirId);
        if (!orgByStructureId.has(sid)) {
          unresolvedOrgs.push({ union: unionCode, id: dirId, nama: rec.nama, kategori: rec.kategori });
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

      // 2. Institutions (Pendidikan, Medis, Media, Penerbitan, Lainnya)
      if (INSTITUTION_CATEGORIES.has(rec.kategori)) {
        const orgCode = cleanStr(detail.orgmast_id);
        const matchedYb = orgCode ? ybByCode.get(orgCode) : null;
        if (matchedYb) {
          const reg = resolveRegion(Number(rec.induk_id ?? 13131), locality, streetAddress, lat, lng, coordPrecision);
          ybEnrichments[matchedYb.entity_id] = {
            adventist_directory_id: dirId,
            directory_url: cleanStr(rec.profil),
            street_address: streetAddress,
            postal_code: postalCode,
            locality_village: locality,
            region_id: reg?.id ?? null,
            province: reg?.province ?? null,
            regency_city: reg?.name ?? null,
            phone_public: cleanStr(detail.telepon),
            website_url: websiteUrl,
            latitude: lat,
            longitude: lng,
            coord_precision: coordPrecision,
            shared_coord_count: sharedCount,
            last_verified_at: lastVerifiedAt,
            language: cleanStr(detail.bahasa)
          };
        } else if (rec.kategori === "Pendidikan") {
          const parentSid = Number(rec.induk_id);
          const levelMeta = inferSchoolLevelFromJenis(rec.jenis, rec.nama);
          const reg = resolveRegion(parentSid, locality, streetAddress, lat, lng, coordPrecision);
          extraSchools.push({
            directory_entity_id: dirId,
            orgmast_code: orgCode,
            name: cleanStr(rec.nama),
            school_level: levelMeta.level,
            entity_subtype: levelMeta.subtype,
            is_boarding: levelMeta.boarding,
            parent_structure_id: parentSid,
            region_id: reg?.id ?? null,
            province: reg?.province ?? null,
            regency_city: reg?.name ?? null,
            locality_village: locality,
            street_address: streetAddress,
            postal_code: postalCode,
            latitude: lat,
            longitude: lng,
            coord_precision: coordPrecision,
            shared_coord_count: sharedCount,
            website_url: websiteUrl,
            directory_url: cleanStr(rec.profil),
            last_verified_at: lastVerifiedAt
          });
        } else {
          const parentSid = Number(rec.induk_id);
          const reg = resolveRegion(parentSid, locality, streetAddress, lat, lng, coordPrecision);
          extraInstitutions.push({
            directory_entity_id: dirId,
            orgmast_code: orgCode,
            entity_category: rec.kategori === "Medis" ? "health" : rec.kategori === "Media" ? "media" : rec.kategori === "Penerbitan" ? "publishing" : "other",
            entity_subtype: cleanStr(rec.jenis)?.toLowerCase().replace(/[^a-z0-9]+/g, "_") ?? "institution",
            name: cleanStr(rec.nama),
            parent_structure_id: parentSid,
            region_id: reg?.id ?? null,
            province: reg?.province ?? null,
            regency_city: reg?.name ?? null,
            locality_village: locality,
            street_address: streetAddress,
            postal_code: postalCode,
            phone_public: cleanStr(detail.telepon),
            latitude: lat,
            longitude: lng,
            coord_precision: coordPrecision,
            shared_coord_count: sharedCount,
            website_url: websiteUrl,
            directory_url: cleanStr(rec.profil),
            last_verified_at: lastVerifiedAt
          });
        }
        continue;
      }

      // 3. Local Congregations (Jemaat: Church + Company)
      if (rec.kategori !== "Jemaat") continue;

      const parentSid = Number(rec.induk_id);
      const parentOrg = orgByStructureId.get(parentSid);
      if (!parentOrg) {
        unresolvedOrgs.push({ union: unionCode, id: dirId, nama: rec.nama, induk_id: rec.induk_id, induk: rec.induk });
        continue;
      }

      const isCompany = String(rec.jenis).toLowerCase() === "company";
      const orgmastTypeCode = isCompany ? "CCO" : "CCH";
      const entitySubtype = isCompany ? "company" : "church";
      uStat.congregations++;
      if (isCompany) uStat.companies_cco++;
      else uStat.churches_cch++;

      const normName = normalizeMatchText(rec.nama);
      const matchedCurated =
        curatedByDirId.get(dirId) ??
        curatedByOrgAndName.get(`${parentSid}|${normName}`) ??
        null;

      const canonicalId = matchedCurated?.entity_id ?? `adir:${dirId}`;

      // Non-destructive OSM exact-building enrichment within SAME Conference/Mission
      let matchedOsm = null;
      if (normName.length >= 4) {
        matchedOsm = osm.find((o) => {
          if (usedOsmIds.has(`${o.osm_type}/${o.osm_id}`)) return false;
          if (o.parent_structure_id !== parentSid) return false;
          return normalizeMatchText(o.name) === normName;
        }) ?? null;
      }

      let finalLat = lat;
      let finalLng = lng;
      let finalCoordPrecision = coordPrecision;
      let finalSharedCount = sharedCount;
      let buildingOsmId = null;

      if (matchedOsm) {
        usedOsmIds.add(`${matchedOsm.osm_type}/${matchedOsm.osm_id}`);
        buildingOsmId = `${matchedOsm.osm_type}/${matchedOsm.osm_id}`;
        if (finalCoordPrecision === "none" || finalCoordPrecision === "directory_shared") {
          finalLat = matchedOsm.latitude;
          finalLng = matchedOsm.longitude;
          finalCoordPrecision = "exact_building";
          finalSharedCount = 1;
        }
        osmEnrichedMatches.push({
          entity_id: canonicalId,
          name: rec.nama,
          osm_id: buildingOsmId,
          old_precision: coordPrecision,
          new_precision: finalCoordPrecision
        });
      }

      // Privacy guard: strip personal phone numbers/emails from local church listings
      if (detail.telepon) piiStrippedCount.phone++;
      if (detail.email) piiStrippedCount.email++;

      const region = resolveRegion(parentSid, locality, streetAddress, finalLat, finalLng, finalCoordPrecision);
      const ancestors = parentOrg.tree_path.split("|").map(Number).filter((n) => Number.isFinite(n) && n > 0);
      const officialName = cleanStr(rec.nama);
      const aliases = [...(matchedCurated?.aliases ?? [])];

      const externalIds = [{ source_system: "adventist_directory_id", external_id: dirId }];
      if (cleanStr(detail.orgmast_id)) {
        externalIds.push({ source_system: "orgmast_code", external_id: cleanStr(detail.orgmast_id) });
      }
      if (buildingOsmId) {
        externalIds.push({ source_system: "osm_building_id", external_id: buildingOsmId });
      }

      const schedules = parseWorshipSchedules(detail.ibadah);

      congregations.push({
        entity_id: canonicalId,
        entity_category: "church",
        entity_subtype: entitySubtype,
        orgmast_type_code: orgmastTypeCode,
        name: matchedCurated?.name ?? officialName,
        name_official: officialName,
        parent_structure_id: parentSid,
        parent_org_id: parentOrg.org_id,
        union_org_id: ancestors[2] ? `org:${ancestors[2]}` : (parentOrg.level === 2 ? parentOrg.org_id : null),
        division_org_id: ancestors[1] ? `org:${ancestors[1]}` : "org:13370",
        country_id: "ID",
        region_id: matchedCurated?.region_id ?? region?.id ?? null,
        province: matchedCurated?.province ?? region?.province ?? null,
        regency_city: matchedCurated?.regency_city ?? region?.name ?? null,
        district_kecamatan: matchedCurated?.district_kecamatan ?? null,
        locality_village: locality ?? matchedCurated?.locality_village ?? null,
        street_address: streetAddress,
        postal_code: postalCode,
        latitude: finalLat,
        longitude: finalLng,
        coord_precision: finalCoordPrecision,
        shared_coord_count: finalSharedCount,
        website_url: websiteUrl,
        directory_url: cleanStr(rec.profil),
        published_membership_count: Number.isFinite(detail.anggota) ? detail.anggota : null,
        membership_period: Number.isFinite(detail.anggota) ? `directory_snapshot_${snapshotDate}` : null,
        service_schedules: schedules,
        building_osm_id: buildingOsmId,
        verification_status: isProfileVerified ? "official" : "partial",
        primary_source: "adventist_directory",
        last_verified_at: lastVerifiedAt,
        source_url: cleanStr(rec.profil),
        retrieved_at: `${snapshotDate}T00:00:00.000Z`,
        external_ids: externalIds,
        aliases
      });
    }
  }

  const namingStats = applyCongregationDisplayNames(congregations, orgByStructureId);
  congregations.sort((a, b) => a.name_official.localeCompare(b.name_official) || a.entity_id.localeCompare(b.entity_id));

  const allThreeUnions = ["EIUC", "WIUM", "WEIN"];
  const pendingUnions = allThreeUnions.filter((u) => !loadedUnions.includes(u));

  writeJson(OUT_CONGREGATIONS, {
    source: "adventist_organizational_directory",
    status: pendingUnions.length === 0 ? "ACQUIRED_ALL_INDONESIA_UNIONS" : `ACQUIRED_${loadedUnions.join("_")}_PARTIAL_NATIONAL`,
    union_scope: loadedUnions,
    pending_unions: pendingUnions,
    snapshot_date: latestSnapshotDate,
    retrieved_at: nowIso,
    license_note: "Official Seventh-day Adventist Organizational Directory (GC ASTR) — Union packages supplied by project owner.",
    count: congregations.length,
    per_union_stats: perUnionStats,
    congregations
  });

  writeJson(OUT_YB_ENRICHMENT, {
    source: "adventist_organizational_directory",
    snapshot_date: latestSnapshotDate,
    count: Object.keys(ybEnrichments).length,
    enrichments: ybEnrichments
  });

  writeJson(OUT_EXTRA_SCHOOLS, {
    source: "adventist_organizational_directory",
    snapshot_date: latestSnapshotDate,
    count: extraSchools.length,
    schools: extraSchools
  });

  writeJson(OUT_EXTRA_INSTITUTIONS, {
    source: "adventist_organizational_directory",
    snapshot_date: latestSnapshotDate,
    count: extraInstitutions.length,
    institutions: extraInstitutions
  });

  writeJson(OUT_ORG_ENRICHMENT, {
    source: "adventist_organizational_directory",
    snapshot_date: latestSnapshotDate,
    count: orgEnrichments.length,
    organizations: orgEnrichments
  });

  const stats = {
    unions_loaded: loadedUnions,
    pending_unions: pendingUnions,
    total_input_records: totalInputRecords,
    organizations_enriched: orgEnrichments.length,
    yearbook_institutions_enriched: Object.keys(ybEnrichments).length,
    extra_directory_schools: extraSchools.length,
    extra_directory_institutions: extraInstitutions.length,
    congregations_imported: congregations.length,
    churches_cch: congregations.filter((c) => c.orgmast_type_code === "CCH").length,
    companies_cco: congregations.filter((c) => c.orgmast_type_code === "CCO").length,
    congregations_verified_official: congregations.filter((c) => c.verification_status === "official").length,
    congregations_partial_pending: congregations.filter((c) => c.verification_status === "partial").length,
    congregations_with_gps: congregations.filter((c) => c.latitude !== null).length,
    congregations_single_pin: congregations.filter((c) => c.coord_precision === "directory_single" || c.coord_precision === "exact_building").length,
    congregations_shared_pin: congregations.filter((c) => c.coord_precision === "directory_shared").length,
    congregations_no_gps: congregations.filter((c) => c.coord_precision === "none").length,
    congregations_with_region_id: congregations.filter((c) => c.region_id !== null).length,
    naming_city_stripped_count: namingStats.strippedCount,
    naming_collision_guarded_count: namingStats.collisionGuardedCount,
    osm_enriched_count: osmEnrichedMatches.length,
    pii_stripped_on_congregations: piiStrippedCount,
    unresolved_orgs: unresolvedOrgs.length,
    invalid_coords_rejected: invalidCoordsRejected.length,
    per_union: perUnionStats
  };

  console.log("=== MULTI-UNION PACKAGE IMPORT COMPLETE ===");
  console.log(JSON.stringify(stats, null, 2));
  if (unresolvedOrgs.length > 0) console.warn("UNRESOLVED ORGS:", unresolvedOrgs);
}

main();
