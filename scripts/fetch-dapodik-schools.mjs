import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MASTER_DIR = path.join(ROOT, "data", "master");
const OVERRIDES_DIR = path.join(ROOT, "data", "overrides");
const RAW_JSON = path.join(ROOT, "sources", "raw", "dapodik-schools-raw.json");
const OUT_FILE = path.join(ROOT, "data", "countries", "ID", "dapodik-schools.json");

const SEARCH_KEYWORDS = ["ADVENT"];
const PUBLIC_SEARCH_ENDPOINTS = [
  (q) => `https://api-sekolah-indonesia.vercel.app/sekolah/s?sekolah=${encodeURIComponent(q)}&perPage=500`
];

const POSITIVE_PATTERN = /\b(ADVENT|ADVENTIST|GMAHK|YPA)\b/i;
const FALSE_POSITIVE_PATTERN = /\b(ADVENTURE|ADVENTURA|NEGERI|SDN|SMPN|SMAN|SMKN|INPRES|GMIM|MUHAMMADIYAH|KATOLIK|ISLAM)\b/i;

function isAdventistSchoolName(name) {
  const s = String(name ?? "").trim();
  if (!s) return false;
  if (FALSE_POSITIVE_PATTERN.test(s)) return false;
  return POSITIVE_PATTERN.test(s);
}

function normalizeSchoolLevel(rawLevel, name) {
  const s = `${rawLevel ?? ""} ${name ?? ""}`.toUpperCase();
  if (/\b(PAUD|TK|KB|TPA|SPS)\b/.test(s)) return "PAUD_TK";
  if (/\b(SMK)\b/.test(s)) return "SMK";
  if (/\b(SMA|SLA|ACADEMY)\b/.test(s)) return "SMA";
  if (/\b(SMP|SLTP|JUNIOR HIGH)\b/.test(s)) return "SMP";
  if (/\b(SD|SDS|SDN|ELEMENTARY)\b/.test(s)) return "SD";
  if (/\b(UNIVERSITAS|UNIVERSITY|STIE|STKIP|STIKES|AKPER|POLITEKNIK|PT)\b/.test(s)) return "PT";
  return null;
}

function normalizeProvince(raw) {
  return String(raw ?? "")
    .replace(/^Prop\.\s*/i, "")
    .replace(/^Provinsi\s*/i, "")
    .replace(/^Prov\.\s*/i, "")
    .replace(/^D\.K\.I\.\s*/i, "DKI ")
    .replace(/^D\.I\.\s*/i, "Daerah Istimewa ")
    .trim() || null;
}

function normalizeRegency(raw) {
  const cleaned = String(raw ?? "")
    .replace(/^Kab\.\s*/i, "Kabupaten ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const aliases = {
    "kabupaten jaya wijaya": "Kabupaten Jayawijaya",
    "kabupaten memberamo raya": "Kabupaten Mamberamo Raya",
    "kabupaten bolaang mongondow utara": "Kabupaten Bolaang Mongondow Utara",
    "kota adm. jakarta pusat": "Kota Jakarta Pusat",
    "kota adm. jakarta utara": "Kota Jakarta Utara",
    "kota adm. jakarta barat": "Kota Jakarta Barat",
    "kota adm. jakarta selatan": "Kota Jakarta Selatan",
    "kota adm. jakarta timur": "Kota Jakarta Timur"
  };
  return aliases[cleaned.toLowerCase()] ?? cleaned;
}

function validIndonesiaCoord(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
  if (la === 0 && lo === 0) return null;
  if (la < -11.5 || la > 6.5 || lo < 94.5 || lo > 141.5) return null;
  return { lat: Number(la.toFixed(6)), lng: Number(lo.toFixed(6)) };
}

function buildOrgAndRegionResolver() {
  const regions = JSON.parse(fs.readFileSync(path.join(MASTER_DIR, "indonesia-regions.json"), "utf8")).regions;
  const orgOverrides = JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, "indonesia-org-names.json"), "utf8")).organizations;

  const regionByExact = new Map();
  const regionByCityOnly = new Map();
  for (const r of regions) {
    regionByExact.set(`${r.province.toLowerCase()}|${r.name.toLowerCase()}`, r);
    regionByCityOnly.set(r.name.toLowerCase(), r);
  }

  const provinceToField = new Map();
  for (const [idStr, meta] of Object.entries(orgOverrides)) {
    const sid = Number(idStr);
    if (!Array.isArray(meta.provinces)) continue;
    for (const p of meta.provinces) {
      if (!provinceToField.has(p.toLowerCase())) provinceToField.set(p.toLowerCase(), sid);
    }
  }

  return (province, regencyCity) => {
    const p = normalizeProvince(province);
    const c = normalizeRegency(regencyCity);
    const region =
      (p && c ? regionByExact.get(`${p.toLowerCase()}|${c.toLowerCase()}`) : null) ??
      (c ? regionByCityOnly.get(c.toLowerCase()) : null);
    const provKey = (region?.province ?? p ?? "").toLowerCase();
    const cityKey = (region?.name ?? c ?? "").toLowerCase();

    let fieldId = provinceToField.get(provKey) ?? 13131;
    if (provKey === "sulawesi utara") {
      if (cityKey.includes("sangihe") || cityKey.includes("talaud") || cityKey.includes("sitaro")) fieldId = 13401;
      else if (cityKey.includes("bolaang") || cityKey.includes("kotamobagu")) fieldId = 30247;
      else if (cityKey.includes("bitung") || cityKey.includes("minahasa utara")) fieldId = 53909;
      else if (cityKey.includes("manado")) fieldId = 13400;
      else fieldId = 13412;
    } else if (provKey === "sulawesi selatan" && (cityKey.includes("luwu") || cityKey.includes("palopo") || cityKey.includes("toraja"))) {
      fieldId = 53186;
    } else if (provKey === "dki jakarta" && (cityKey.includes("barat") || cityKey.includes("selatan"))) {
      fieldId = 180285;
    } else if (provKey === "jawa barat") {
      if (cityKey.includes("bekasi") || cityKey.includes("depok") || cityKey.includes("bogor") || cityKey.includes("sukabumi")) fieldId = 13132;
      else fieldId = 13137;
    }

    return {
      region_id: region?.id ?? null,
      province: region?.province ?? p,
      regency_city: region?.name ?? c,
      parent_structure_id: fieldId
    };
  };
}

async function fetchPublicSchools() {
  const byNpsn = new Map();
  for (const keyword of SEARCH_KEYWORDS) {
    for (const buildUrl of PUBLIC_SEARCH_ENDPOINTS) {
      const url = buildUrl(keyword);
      console.log(`Fetching Dapodik mirror: ${url}`);
      const res = await fetch(url, {
        headers: { "User-Agent": "SabatKu-Church-Data/1.0 (https://sabatku.id)" }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const json = await res.json();
      const rows = Array.isArray(json.dataSekolah) ? json.dataSekolah : (Array.isArray(json) ? json : []);
      for (const row of rows) {
        const npsn = String(row.npsn ?? "").trim();
        const name = String(row.sekolah ?? row.nama ?? "").trim();
        if (!npsn || !isAdventistSchoolName(name)) continue;
        byNpsn.set(npsn, row);
      }
    }
  }
  return [...byNpsn.values()];
}

async function main() {
  const resolveGeo = buildOrgAndRegionResolver();
  let rawRows = [];
  let sourceLabel = "kemendikdasmen_dapodik";

  if (fs.existsSync(RAW_JSON)) {
    console.log(`Loading local raw Dapodik export: ${RAW_JSON}`);
    const loaded = JSON.parse(fs.readFileSync(RAW_JSON, "utf8"));
    rawRows = Array.isArray(loaded) ? loaded : (loaded.dataSekolah ?? loaded.schools ?? []);
  } else {
    rawRows = await fetchPublicSchools();
  }

  const dedup = new Map();
  for (const r of rawRows) {
    const npsn = String(r.npsn ?? "").replace(/\D/g, "").trim();
    const name = String(r.sekolah ?? r.nama ?? r.name ?? "").replace(/\s+/g, " ").trim();
    if (!npsn || !isAdventistSchoolName(name)) continue;

    const geo = resolveGeo(r.propinsi ?? r.province, r.kabupaten_kota ?? r.regency_city);
    const coord = validIndonesiaCoord(r.lintang ?? r.latitude, r.bujur ?? r.longitude);
    const level = normalizeSchoolLevel(r.bentuk ?? r.school_level, name);

    dedup.set(npsn, {
      npsn,
      name,
      school_level: level,
      is_boarding: /\b(SLA|ASRAMA|BOARDING)\b/i.test(name),
      accreditation: r.akreditasi ?? r.accreditation ?? null,
      parent_structure_id: geo.parent_structure_id,
      region_id: geo.region_id,
      province: geo.province,
      regency_city: geo.regency_city,
      district_kecamatan: String(r.kecamatan ?? r.district_kecamatan ?? "").replace(/^Kec\.\s*/i, "").trim() || null,
      street_address: String(r.alamat_jalan ?? r.street_address ?? "").trim() || null,
      latitude: coord?.lat ?? null,
      longitude: coord?.lng ?? null,
      coord_precision: coord ? "street" : "none",
      source_url: `https://sekolah.data.kemdikbud.go.id/index.php/chome/profil/${npsn}`
    });
  }

  const schools = [...dedup.values()].sort((a, b) => a.name.localeCompare(b.name) || a.npsn.localeCompare(b.npsn));
  const out = {
    source: sourceLabel,
    retrieved_at: new Date().toISOString(),
    license_note: "Public Indonesian school registry metadata (Kemendikdasmen Dapodik).",
    count: schools.length,
    schools
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`Saved ${schools.length} Indonesian Adventist schools (Dapodik) -> ${OUT_FILE}`);
}

main().catch((err) => {
  console.error("fetch-dapodik-schools failed:", err.message);
  process.exitCode = 1;
});
