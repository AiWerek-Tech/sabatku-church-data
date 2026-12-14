import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const MASTER_DIR = path.join(ROOT, "data", "master");
const OVERRIDES_DIR = path.join(ROOT, "data", "overrides");
const DAPODIK_FILE = path.join(ROOT, "data", "countries", "ID", "dapodik-schools.json");
const OUT_FILE = path.join(ROOT, "data", "countries", "ID", "research-enrichment.json");

const DEFAULT_RESEARCH_DIR = process.env.SABATKU_RESEARCH_DIR || "D:\\SABATKU-KONTEN\\ASTR\\Directory";

function parseArgs() {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--source-dir");
  const sourceDir = idx !== -1 && args[idx + 1] ? args[idx + 1] : DEFAULT_RESEARCH_DIR;
  return { sourceDir };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function cleanStr(val) {
  if (val == null) return null;
  const s = String(val).replace(/\s+/g, " ").trim();
  return s.length > 0 ? s : null;
}

function validHttpsUrl(raw) {
  const s = cleanStr(raw);
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) return null;
  if (/google\.com\/maps|maps\.app\.goo\.gl/i.test(s)) return null;
  return s;
}

function validIndonesiaCoord(lat, lng) {
  if (lat == null || lng == null || String(lat).trim() === "" || String(lng).trim() === "") return null;
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
  if (la === 0 && lo === 0) return null;
  if (Math.abs(la - (-0.789275)) < 0.0001 && Math.abs(lo - 113.921327) < 0.0001) return null;
  if (la < -11.5 || la > 6.5 || lo < 94.5 || lo > 141.5) return null;
  return { lat: Number(la.toFixed(6)), lng: Number(lo.toFixed(6)) };
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeProvince(raw) {
  const s = cleanStr(raw);
  if (!s) return null;
  return s
    .replace(/^Prop\.\s*/i, "")
    .replace(/^Provinsi\s*/i, "")
    .replace(/^Prov\.\s*/i, "")
    .replace(/^D\.K\.I\.\s*/i, "DKI ")
    .replace(/^D\.I\.\s*/i, "Daerah Istimewa ")
    .replace(/^Daerah Khusus Ibukota\s*/i, "DKI ")
    .trim();
}

function normalizeRegency(raw) {
  const s = cleanStr(raw);
  if (!s) return null;
  const cleaned = s
    .replace(/^Kab\.\s*/i, "Kabupaten ")
    .replace(/\s+/g, " ")
    .trim();
  const aliases = {
    "kabupaten jaya wijaya": "Kabupaten Jayawijaya",
    "kabupaten memberamo raya": "Kabupaten Mamberamo Raya",
    "kabupaten labuhan batu": "Kabupaten Labuhanbatu",
    "kabupaten bolaang mongondow utara": "Kabupaten Bolaang Mongondow Utara",
    "kota pematangsiantar": "Kota Pematangsiantar",
    "kota pematang siantar": "Kota Pematangsiantar",
    "pematangsiantar": "Kota Pematangsiantar",
    "pematang siantar": "Kota Pematangsiantar",
    "palangka raya": "Kota Palangka Raya",
    "kota palangkaraya": "Kota Palangka Raya",
    "palangkaraya": "Kota Palangka Raya",
    "kota jakarta selatan": "Kota Adm. Jakarta Selatan",
    "kota jakarta pusat": "Kota Adm. Jakarta Pusat",
    "kota jakarta barat": "Kota Adm. Jakarta Barat",
    "kota jakarta timur": "Kota Adm. Jakarta Timur",
    "kota jakarta utara": "Kota Adm. Jakarta Utara",
    "jakarta selatan": "Kota Adm. Jakarta Selatan",
    "jakarta pusat": "Kota Adm. Jakarta Pusat",
    "jakarta barat": "Kota Adm. Jakarta Barat",
    "jakarta timur": "Kota Adm. Jakarta Timur",
    "jakarta utara": "Kota Adm. Jakarta Utara",
    "bandung": "Kota Bandung",
    "manado": "Kota Manado",
    "medan": "Kota Medan",
    "surabaya": "Kota Surabaya",
    "pontianak": "Kota Pontianak",
    "balikpapan": "Kota Balikpapan",
    "ambon": "Kota Ambon",
    "jayapura": "Kota Jayapura",
    "sorong": "Kota Sorong",
    "pekanbaru": "Kota Pekanbaru",
    "makassar": "Kota Makassar",
    "palu": "Kota Palu",
    "tomohon": "Kota Tomohon",
    "palembang": "Kota Palembang",
    "kupang": "Kota Kupang",
    "salatiga": "Kota Salatiga",
    "tahuna": "Kabupaten Kepulauan Sangihe",
    "bolmong": "Kabupaten Bolaang Mongondow",
    "timika": "Kabupaten Mimika",
    "timika (papua tengah)": "Kabupaten Mimika",
    "luwu toraja - palopo": "Kota Palopo",
    "kolongan - bitung": "Kabupaten Minahasa Utara",
    "jakarta": "Kota Tangerang Selatan",
    "dki jakarta": "Kota Adm. Jakarta Selatan",
  };
  return aliases[cleaned.toLowerCase()] ?? cleaned;
}

function buildGeoOrgResolver() {
  const regions = readJson(path.join(MASTER_DIR, "indonesia-regions.json")).regions;
  const orgOverrides = readJson(path.join(OVERRIDES_DIR, "indonesia-org-names.json")).organizations;

  const regionByExact = new Map();
  const regionByName = new Map();
  const regionByCompactName = new Map();
  for (const r of regions) {
    regionByExact.set(`${r.province.toLowerCase()}|${r.name.toLowerCase()}`, r);
    regionByName.set(r.name.toLowerCase(), r);
    regionByCompactName.set(r.name.toLowerCase().replace(/[^a-z0-9]/g, ""), r);
  }

  const provinceToField = new Map();
  for (const [idStr, meta] of Object.entries(orgOverrides)) {
    const sid = Number(idStr);
    if (!Array.isArray(meta.provinces)) continue;
    for (const p of meta.provinces) {
      if (!provinceToField.has(p.toLowerCase())) provinceToField.set(p.toLowerCase(), sid);
    }
  }

  function nearestRegion(lat, lng) {
    if (typeof lat !== "number" || typeof lng !== "number") return null;
    let best = null;
    let bestDist = Infinity;
    for (const r of regions) {
      const d = haversineMeters(lat, lng, r.latitude, r.longitude);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return bestDist <= 150_000 ? best : null;
  }

  return function resolve(provinceRaw, regencyRaw, coord = null) {
    const p = normalizeProvince(provinceRaw);
    const c = normalizeRegency(regencyRaw);

    let region =
      (p && c ? regionByExact.get(`${p.toLowerCase()}|${c.toLowerCase()}`) : null) ??
      (c ? regionByName.get(c.toLowerCase()) : null) ??
      (c ? regionByCompactName.get(c.toLowerCase().replace(/[^a-z0-9]/g, "")) : null) ??
      (c ? regionByName.get(`kabupaten ${c.toLowerCase()}`) : null) ??
      (c ? regionByName.get(`kota ${c.toLowerCase()}`) : null) ??
      (coord ? nearestRegion(coord.lat, coord.lng) : null);

    // Fallback fuzzy match within province when formatting differs slightly
    if (!region && p && c) {
      const cNorm = c.toLowerCase().replace(/^(kabupaten|kota)\s+/, "").replace(/[^a-z0-9]/g, "");
      region = regions.find(
        (r) =>
          r.province.toLowerCase() === p.toLowerCase() &&
          r.name.toLowerCase().replace(/^(kabupaten|kota)\s+/, "").replace(/[^a-z0-9]/g, "") === cNorm
      ) ?? null;
    }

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
    } else if (provKey === "papua tengah") {
      fieldId = 180274;
    } else if (provKey === "papua barat daya") {
      fieldId = 180273;
    } else if (provKey === "papua barat") {
      fieldId = 52489;
    } else if (provKey === "papua" || provKey === "papua pegunungan" || provKey === "papua selatan") {
      fieldId = 13410;
    }

    return {
      region_id: region?.id ?? null,
      province: region?.province ?? p,
      regency_city: region?.name ?? c,
      parent_structure_id: fieldId,
    };
  };
}

function normalizeSchoolLevelForDirectory(rawLevel) {
  const u = String(rawLevel ?? "").trim().toUpperCase();
  if (u === "TK" || u === "KB" || u === "PAUD" || u === "TPA" || u === "SPS") {
    return { school_level: "TK/PAUD", entity_subtype: u.toLowerCase() };
  }
  if (u === "SD" || u === "SMP" || u === "SMA" || u === "SMK" || u === "PKBM" || u === "PT") {
    return { school_level: u, entity_subtype: u.toLowerCase() };
  }
  return { school_level: "SD", entity_subtype: "sd" };
}

function commonsSpecialFilePath(pageUrl) {
  const s = cleanStr(pageUrl);
  if (!s) return null;
  const m = s.match(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:(.+)$/i);
  if (!m) return null;
  const filePart = m[1].trim();
  if (!filePart) return null;
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${filePart}?width=960`;
}

function parseOpeningHoursSchedule(rawHours) {
  const s = cleanStr(rawHours);
  if (!s) return null;
  return [{ label: "Jam Operasional", schedule: s, source: "iph" }];
}

function extractSchools(schoolDbPath, resolveGeo, existingDapodikByNpsn) {
  const db = new DatabaseSync(schoolDbPath, { readOnly: true });
  try {
    const rows = db.prepare("SELECT npsn, name, level, province, payload_json FROM schools ORDER BY npsn").all();
    const statsByNpsn = new Map();
    for (const sr of db.prepare("SELECT npsn, payload_json FROM statistics ORDER BY id").all()) {
      const npsnKey = cleanStr(sr.npsn);
      if (!npsnKey) continue;
      statsByNpsn.set(npsnKey, JSON.parse(sr.payload_json));
    }
    const mediaByNpsn = new Map();
    for (const mr of db.prepare("SELECT npsn, payload_json FROM media_links ORDER BY id").all()) {
      const npsnKey = cleanStr(mr.npsn);
      if (!npsnKey) continue;
      const mp = JSON.parse(mr.payload_json);
      const url = validHttpsUrl(mp.source_url);
      if (!url) continue;
      const cat = cleanStr(mp.category) ?? "Dokumentasi Sekolah";
      const list = mediaByNpsn.get(npsnKey) ?? [];
      if (!list.some((x) => x.url === url)) {
        list.push({ label: cat, url, status: cleanStr(mp.status) ?? "DOCUMENTATION_PAGE" });
      }
      mediaByNpsn.set(npsnKey, list);
    }
    const conflictRows = db.prepare("SELECT npsn, payload_json FROM location_conflicts ORDER BY id").all();
    const schoolLocationConflicts = new Map();
    for (const cr of conflictRows) {
      const p = JSON.parse(cr.payload_json);
      const dist = p.distance_m != null && Number.isFinite(Number(p.distance_m)) ? Math.round(Number(p.distance_m)) : null;
      const reason = p.kind === "SAME_ADDRESS_DIFFERENT_GOV_POINTS" ? "same_campus_coord_conflict" : "school_location_conflict";
      for (const npsnVal of [cleanStr(p.npsn ?? cr.npsn), cleanStr(p.related_npsn)]) {
        if (!npsnVal) continue;
        const prev = schoolLocationConflicts.get(npsnVal);
        if (!prev || (dist != null && (prev.distance_m == null || dist > prev.distance_m))) {
          schoolLocationConflicts.set(npsnVal, {
            npsn: npsnVal,
            review_code: "school_location_conflict",
            reason,
            distance_m: dist,
          });
        }
      }
    }
    const out = [];
    const unmapped = [];

    for (const r of rows) {
      const p = JSON.parse(r.payload_json);
      const npsn = cleanStr(r.npsn);
      const name = cleanStr(p.name ?? r.name);
      if (!npsn || !name) continue;

      const existing = existingDapodikByNpsn.get(npsn);
      const coord = validIndonesiaCoord(p.government_latitude, p.government_longitude);
      const geo = resolveGeo(
        p.province ?? r.province ?? existing?.province,
        p.regency_city ?? existing?.regency_city,
        coord
      );
      if (!geo.region_id) {
        unmapped.push({ npsn, name, province: p.province, regency_city: p.regency_city });
      }
      const { school_level, entity_subtype } = normalizeSchoolLevelForDirectory(p.level ?? r.level);
      const sourceUrl = validHttpsUrl(p.profile_url) ?? "https://referensi.data.kemendikdasmen.go.id/";
      const st = statsByNpsn.get(npsn) ?? {};

      const numField = (primary, fallback) => {
        const raw = primary ?? fallback;
        return raw != null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : null;
      };

      const attributes = {};
      if (cleanStr(p.foundation)) attributes.foundation = cleanStr(p.foundation);
      if (cleanStr(p.npyp)) attributes.npyp = cleanStr(p.npyp);
      if (cleanStr(p.email)) attributes.email = cleanStr(p.email);
      if (cleanStr(p.operational_permit)) attributes.operational_permit = cleanStr(p.operational_permit);
      if (cleanStr(p.permit_date)) attributes.permit_date = cleanStr(p.permit_date);
      if (cleanStr(p.principal)) attributes.principal = cleanStr(p.principal);
      if (cleanStr(p.curriculum)) attributes.curriculum = cleanStr(p.curriculum);
      if (cleanStr(p.schedule)) attributes.schedule = cleanStr(p.schedule);
      if (cleanStr(p.semester ?? st.period)) attributes.semester = cleanStr(p.semester ?? st.period);
      if (cleanStr(p.electricity)) attributes.electricity = cleanStr(p.electricity);
      if (numField(p.power_va, null) != null) attributes.power_va = numField(p.power_va, null);
      if (cleanStr(p.internet)) attributes.internet = cleanStr(p.internet);
      if (cleanStr(p.bos)) attributes.bos = cleanStr(p.bos);
      if (numField(p.land_m2, null) != null) attributes.land_m2 = numField(p.land_m2, null);
      if (numField(p.students, st.students) != null) attributes.students = numField(p.students, st.students);
      if (numField(p.male_students, st.male_students) != null) attributes.male_students = numField(p.male_students, st.male_students);
      if (numField(p.female_students, st.female_students) != null) attributes.female_students = numField(p.female_students, st.female_students);
      if (numField(p.teachers, st.teachers) != null) attributes.teachers = numField(p.teachers, st.teachers);
      if (numField(p.class_groups, st.class_groups) != null) attributes.class_groups = numField(p.class_groups, st.class_groups);
      if (numField(p.classrooms, st.classrooms) != null) attributes.classrooms = numField(p.classrooms, st.classrooms);
      if (numField(p.laboratories, st.laboratories) != null) attributes.laboratories = numField(p.laboratories, st.laboratories);
      if (numField(p.libraries, st.libraries) != null) attributes.libraries = numField(p.libraries, st.libraries);
      if (numField(p.teacher_qualified_pct, st.teacher_qualified_pct) != null) attributes.teacher_qualified_pct = numField(p.teacher_qualified_pct, st.teacher_qualified_pct);
      if (numField(p.teacher_certified_pct, st.teacher_certified_pct) != null) attributes.teacher_certified_pct = numField(p.teacher_certified_pct, st.teacher_certified_pct);
      if (validHttpsUrl(p.school_kita_url)) attributes.school_kita_url = validHttpsUrl(p.school_kita_url);
      if (cleanStr(p.statistics_source)) attributes.statistics_source = cleanStr(p.statistics_source);

      out.push({
        npsn,
        name,
        school_level,
        entity_subtype,
        raw_level: cleanStr(p.level ?? r.level),
        parent_structure_id: geo.parent_structure_id,
        region_id: geo.region_id,
        province: geo.province,
        regency_city: geo.regency_city,
        district_kecamatan: cleanStr(p.district),
        locality_village: cleanStr(p.village),
        street_address: cleanStr(p.address),
        postal_code: cleanStr(p.postal_code),
        latitude: coord?.lat ?? null,
        longitude: coord?.lng ?? null,
        coord_precision: coord ? "street" : "none",
        accreditation: cleanStr(p.accreditation),
        phone_public: cleanStr(p.phone),
        website_url: validHttpsUrl(p.website),
        source_url: sourceUrl,
        last_checked_at: cleanStr(p.last_checked_at) ?? "2026-12-15",
        attributes,
        gallery_links: mediaByNpsn.get(npsn) ?? [],
      });
    }

    if (unmapped.length > 0) {
      throw new Error(`Unmapped research schools (null region_id): ${JSON.stringify(unmapped)}`);
    }
    return {
      schools: out,
      schoolLocationConflicts: Array.from(schoolLocationConflicts.values()).sort((a, b) => a.npsn.localeCompare(b.npsn)),
    };
  } finally {
    db.close();
  }
}

const ABC_NAME_OVERRIDES = {
  "iph:abc:jakarta": {
    name: "ABC Tangerang (BSD)",
    aliases: ["ABC Jakarta", "Advent Book Center BSD", "Advent Book Center Jakarta"],
    province: "Banten",
    regency: "Kota Tangerang Selatan",
    parent_structure_id: 180285,
  },
  "iph:abc:dki-jakarta": {
    name: "ABC DKI Jakarta (Saharjo)",
    aliases: ["ABC DKI Jakarta", "Advent Book Center DKI Jakarta", "Advent Book Center Saharjo"],
    province: "DKI Jakarta",
    regency: "Kota Jakarta Selatan",
    parent_structure_id: 13132,
  },
  "iph:abc:salatiga": {
    name: "ABC Salatiga",
    aliases: ["Advent Book Center Salatiga", "ABC Getasan Semarang"],
    province: "Jawa Tengah",
    regency: "Kabupaten Semarang",
    parent_structure_id: 29901,
  },
};

function extractInstitutions(instDbPath, resolveGeo) {
  const db = new DatabaseSync(instDbPath, { readOnly: true });
  try {
    const instRows = db.prepare("SELECT * FROM institutions ORDER BY institution_id").all();
    const coordRows = db.prepare("SELECT * FROM coordinates").all();
    const statRows = db.prepare("SELECT * FROM health_statistics ORDER BY institution_id, metric, category").all();
    const mediaByInst = new Map();
    for (const mr of db.prepare("SELECT institution_id, source_name, page_url, description, checked_on FROM media_links ORDER BY institution_id").all()) {
      const iid = cleanStr(mr.institution_id);
      const url = validHttpsUrl(mr.page_url);
      if (!iid || !url || iid === "id:rs-kupang-project") continue;
      const list = mediaByInst.get(iid) ?? [];
      if (!list.some((x) => x.source_url === url)) {
        const cap = cleanStr(mr.description);
        const sname = cleanStr(mr.source_name) ?? "Referensi Resmi";
        list.push({
          source_name: cap ? `Galeri & Info · ${sname} (${cap})` : `Galeri & Info · ${sname}`,
          source_url: url,
          retrieved_at: `${cleanStr(mr.checked_on) ?? "2026-12-15"}T00:00:00Z`,
          license_note: "Public official/news documentation reference link (not redistributed image).",
        });
      }
      mediaByInst.set(iid, list);
    }
    const compRows = db.prepare("SELECT institution_id, distance_m, status FROM coordinate_comparisons ORDER BY institution_id").all();
    const institutionGpsConflicts = [];
    for (const cr of compRows) {
      if (cr.status !== "CONFLICT_OVER_500M") continue;
      const iid = cleanStr(cr.institution_id);
      if (!iid) continue;
      const dist = cr.distance_m != null && Number.isFinite(Number(cr.distance_m)) ? Math.round(Number(cr.distance_m)) : null;
      institutionGpsConflicts.push({
        institution_id: iid,
        adventist_directory_id: iid.startsWith("astr:") ? iid.slice(5) : null,
        review_code: "institution_gps_conflict",
        distance_m: dist,
      });
    }

    const coordsByInst = new Map();
    for (const c of coordRows) {
      if (!coordsByInst.has(c.institution_id)) coordsByInst.set(c.institution_id, []);
      coordsByInst.get(c.institution_id).push(c);
    }
    const statsByInst = new Map();
    for (const s of statRows) {
      if (!statsByInst.has(s.institution_id)) statsByInst.set(s.institution_id, []);
      statsByInst.get(s.institution_id).push({
        metric: s.metric,
        category: s.category,
        value: s.value,
        unit: s.unit,
        period: s.period,
        source_name: s.source_name,
        source_url: s.source_url,
        checked_on: s.checked_on,
      });
    }

    const enrichments = {};
    const newInstitutions = [];
    const excluded = [];

    for (const r of instRows) {
      const iid = cleanStr(r.institution_id);
      if (!iid) continue;

      // Governance guardrail: never publish unconfirmed/inactive projects as active facilities
      if (r.operational_status === "PROJECT_STATUS_UNKNOWN" || iid === "id:rs-kupang-project") {
        excluded.push({ institution_id: iid, name: r.name, reason: r.operational_status });
        continue;
      }

      const hospitalProfile = r.kemkes_code
        ? {
            kemkes_code: cleanStr(r.kemkes_code),
            hospital_class: cleanStr(r.hospital_class),
            director: cleanStr(r.director),
            director_source_url: validHttpsUrl(r.director_source_url),
            land_area_m2: r.land_area_m2 ?? null,
            building_area_m2: r.building_area_m2 ?? null,
            operational_status: cleanStr(r.operational_status),
            health_statistics: statsByInst.get(iid) ?? [],
          }
        : null;

      // Existing Adventist Directory / Yearbook institutions -> enrichment map keyed by directory_id
      const dirId = cleanStr(r.directory_id) ?? (iid.startsWith("astr:") ? iid.slice(5) : null);
      if (dirId) {
        const srcList = [];
        if (r.kemkes_code) {
          srcList.push({
            source_name: "Kemenkes RI (SIRS RS Online)",
            source_url: `https://sirs.kemkes.go.id/fo/home/profile_rs/${cleanStr(r.kemkes_code)}`,
            retrieved_at: `${cleanStr(r.checked_on) ?? "2026-12-15"}T00:00:00Z`,
            license_note: "Public Indonesian Ministry of Health (Kemenkes RI) hospital registry reference.",
          });
        } else if (validHttpsUrl(r.primary_source_url) && !String(r.primary_source_url).includes("adventistdirectory.org")) {
          srcList.push({
            source_name: cleanStr(r.primary_source_name) ?? "Official Institution Reference",
            source_url: validHttpsUrl(r.primary_source_url),
            retrieved_at: `${cleanStr(r.checked_on) ?? "2026-12-15"}T00:00:00Z`,
            license_note: "Public official institution reference.",
          });
        }

        for (const ml of mediaByInst.get(iid) ?? []) {
          if (!srcList.some((x) => x.source_url === ml.source_url)) srcList.push(ml);
        }

        enrichments[dirId] = {
          institution_id: iid,
          name: cleanStr(r.name),
          phone_public: cleanStr(r.official_phone),
          website_url: validHttpsUrl(r.website),
          services_summary: cleanStr(r.services_summary),
          opening_hours: cleanStr(r.opening_hours),
          operational_status: cleanStr(r.operational_status),
          hospital_profile: hospitalProfile,
          sources: srcList,
        };
        continue;
      }

      // Net-new active institutions: 24 ABCs, RS Advent Palangka Raya, Klinik Tamansari, ADRA & 4 ministries
      const isAbc = iid.startsWith("iph:abc:");
      const isHospital = iid === "kemkes:6271080";
      const isClinic = iid === "id:klinik-tamansari";

      let entityCategory = "other";
      let entitySubtype = "supporting_ministry";
      let verificationStatus = "directory_reference";
      let primarySource = "directory_research";
      let displayName = cleanStr(r.name);
      let aliases = [];
      let overrideGeo = null;

      if (isAbc) {
        entityCategory = "publishing";
        entitySubtype = "abc_bookstore";
        verificationStatus = "official";
        primarySource = "iph";
        const ov = ABC_NAME_OVERRIDES[iid];
        if (ov) {
          displayName = ov.name;
          aliases = ov.aliases;
          overrideGeo = ov;
        } else {
          aliases = [displayName.replace(/^ABC\s+/i, "Advent Book Center ")];
        }
      } else if (isHospital) {
        entityCategory = "health";
        entitySubtype = "hospital";
        verificationStatus = "official";
        primarySource = "kemenkes_sirs";
        aliases = ["Rumah Sakit Advent Palangka Raya", "RSA Palangka Raya"];
      } else if (isClinic) {
        entityCategory = "health";
        entitySubtype = "clinic";
        verificationStatus = "directory_reference";
        primarySource = "kemenkes_keslan";
      } else if (r.category === "Kemanusiaan") {
        entityCategory = "other";
        entitySubtype = "humanitarian";
        verificationStatus = "directory_reference";
        primarySource = "directory_research";
        if (iid === "id:adra") {
          aliases = ["Adventist Development and Relief Agency Indonesia", "ADRA"];
        }
      } else {
        entityCategory = "other";
        entitySubtype = "supporting_ministry";
        verificationStatus = "directory_reference";
        primarySource = "directory_research";
      }

      // Only accept non-Google-Maps coordinates (publisher official direction coords / official coords)
      const safeCoordRow = (coordsByInst.get(iid) ?? []).find(
        (c) => !/google/i.test(String(c.source_name ?? ""))
      );
      const coord = safeCoordRow ? validIndonesiaCoord(safeCoordRow.latitude, safeCoordRow.longitude) : null;

      let geo;
      if (overrideGeo) {
        geo = resolveGeo(overrideGeo.province, overrideGeo.regency, coord);
        geo.parent_structure_id = overrideGeo.parent_structure_id;
      } else if (iid === "id:adra") {
        geo = resolveGeo("DKI Jakarta", "Kota Adm. Jakarta Selatan", coord);
        geo.parent_structure_id = 13131;
      } else if (iid === "id:yapi") {
        geo = { region_id: null, province: null, regency_city: null, parent_structure_id: 13131 };
      } else if (iid === "id:ychp") {
        geo = { region_id: null, province: "Papua", regency_city: null, parent_structure_id: 13410 };
      } else if (iid === "id:asi-jbc") {
        geo = { region_id: null, province: "DKI Jakarta", regency_city: null, parent_structure_id: 180285 };
      } else {
        geo = resolveGeo(null, r.locality, coord);
      }

      const sourceUrl = validHttpsUrl(r.primary_source_url) ?? (isAbc ? "https://www.iph.or.id/" : null);
      const sourceName =
        isAbc
          ? "Indonesia Publishing House (IPH / ABC)"
          : isHospital
            ? "Kemenkes RI (SIRS RS Online)"
            : cleanStr(r.primary_source_name) ?? "Public Institutional Reference";

      newInstitutions.push({
        entity_id: iid,
        entity_category: entityCategory,
        entity_subtype: entitySubtype,
        name: displayName,
        name_official: cleanStr(r.name),
        parent_structure_id: geo.parent_structure_id,
        region_id: geo.region_id,
        province: geo.province,
        regency_city: geo.regency_city,
        street_address: cleanStr(r.address),
        latitude: coord?.lat ?? null,
        longitude: coord?.lng ?? null,
        coord_precision: coord ? "street" : "none",
        phone_public: cleanStr(r.official_phone),
        website_url: validHttpsUrl(r.website) ?? (isAbc ? "https://www.iph.or.id/" : null),
        service_schedules: parseOpeningHoursSchedule(r.opening_hours),
        verification_status: verificationStatus,
        primary_source: primarySource,
        last_verified_at: `${cleanStr(r.checked_on) ?? "2026-12-15"}T00:00:00Z`,
        aliases: aliases.map((a) => ({ alias_name: a, alias_type: "local" })),
        external_ids: [
          ...(r.kemkes_code ? [{ source_system: "kemenkes_rs_code", external_id: cleanStr(r.kemkes_code) }] : []),
          ...(isAbc ? [{ source_system: "iph_abc_id", external_id: iid }] : []),
        ],
        sources: [
          {
            source_name: sourceName,
            source_url: sourceUrl,
            retrieved_at: `${cleanStr(r.checked_on) ?? "2026-12-15"}T00:00:00Z`,
            license_note: isAbc
              ? "Official Indonesia Publishing House (IPH) Advent Book Center directory."
              : isHospital
                ? "Public Indonesian Ministry of Health (Kemenkes RI) hospital registry."
                : "Public institutional reference; operational details subject to direct confirmation.",
          },
          ...(mediaByInst.get(iid) ?? []).filter((ml) => ml.source_url !== sourceUrl),
        ],
        services_summary: cleanStr(r.services_summary),
        hospital_profile: hospitalProfile,
      });
    }

    return { enrichments, newInstitutions, excluded, institutionGpsConflicts };
  } finally {
    db.close();
  }
}

function extractChurches(churchDbPath) {
  const db = new DatabaseSync(churchDbPath, { readOnly: true });
  try {
    // 1. OSM building candidates (strictly ODbL open data; never Google Maps scraping)
    const osmRows = db.prepare("SELECT church_id, payload_json FROM osm_candidates ORDER BY church_id").all();
    const osmEnrichments = [];
    for (const r of osmRows) {
      const cid = cleanStr(r.church_id);
      if (!cid || !cid.startsWith("astr:")) continue;
      const p = JSON.parse(r.payload_json);
      const adirId = cid.slice(5);
      const coord = validIndonesiaCoord(p.latitude, p.longitude);
      const wayId = cleanStr(p.osm_way_id);
      const distDir = p.distance_to_directory_m != null && p.distance_to_directory_m !== "" ? Number(p.distance_to_directory_m) : null;
      // Apply exact building coordinate ONLY when directory lacked coordinates OR delta <= 50m (Rampal = 43.7m)
      const applyCoordinates = coord != null && (distDir === null || (Number.isFinite(distDir) && distDir <= 50));
      osmEnrichments.push({
        adventist_directory_id: adirId,
        name: cleanStr(p.name),
        building_osm_id: wayId ? `way/${wayId}` : null,
        osm_url: validHttpsUrl(p.osm_url) ?? (wayId ? `https://www.openstreetmap.org/way/${wayId}` : null),
        latitude: coord?.lat ?? null,
        longitude: coord?.lng ?? null,
        distance_to_directory_m: distDir,
        apply_coordinates: applyCoordinates,
        license_note: "© OpenStreetMap contributors (ODbL 1.0)",
        checked_at: cleanStr(p.checked_at) ?? "2026-12-15",
      });
    }

    // 2. Strictly CC-licensed Wikimedia Commons photos (10 references across 6 churches)
    const mediaRows = db.prepare("SELECT church_id, payload_json FROM media_references ORDER BY church_id, id").all();
    const ccByChurch = new Map();
    let skippedNonCc = 0;
    for (const r of mediaRows) {
      const p = JSON.parse(r.payload_json);
      const isCcOpen =
        p.redistribution === "ALLOWED_WITH_LICENSE_CONDITIONS" &&
        /^CC\s+BY/i.test(String(p.license ?? "").trim()) &&
        /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/i.test(String(p.source_page_url ?? "").trim());
      if (!isCcOpen) {
        skippedNonCc++;
        continue;
      }
      const cid = cleanStr(r.church_id);
      if (!cid || !cid.startsWith("astr:")) continue;
      const adirId = cid.slice(5);
      const imageUrl = commonsSpecialFilePath(p.source_page_url);
      if (!imageUrl) continue;
      if (!ccByChurch.has(adirId)) ccByChurch.set(adirId, []);
      ccByChurch.get(adirId).push({
        title: cleanStr(p.title),
        picture_url: imageUrl,
        source_page_url: cleanStr(p.source_page_url),
        author: cleanStr(p.author) ?? "Wikimedia Commons contributor",
        license: cleanStr(p.license),
        license_url: validHttpsUrl(p.license_url),
        photo_date: cleanStr(p.photo_date),
        checked_at: cleanStr(p.checked_at) ?? "2026-12-15",
      });
    }
    const ccMedia = [];
    for (const [adirId, items] of ccByChurch.entries()) {
      // Pick newest dated photo as primary picture_url
      const sorted = [...items].sort((a, b) => String(b.photo_date ?? "").localeCompare(String(a.photo_date ?? "")));
      ccMedia.push({
        adventist_directory_id: adirId,
        primary_picture_url: sorted[0].picture_url,
        attributions: sorted,
      });
    }

    // 3. Official Adventist & Government external sources (strictly excluding Google Maps & non-HTTPS)
    const ALLOWED_EXT_SOURCE_RE = /^(GMAHK|Uni Indonesia|Hope Channel|Advent DSKU|Blog resmi GMAHK|Pemkab|Pusdatin Kemenag|Portal Media DKI)/i;
    const extRows = db.prepare("SELECT church_id, source_url, payload_json FROM external_sources ORDER BY church_id, id").all();
    const extByChurch = new Map();
    const seenPair = new Set();
    for (const r of extRows) {
      const cid = cleanStr(r.church_id);
      if (!cid || !cid.startsWith("astr:")) continue;
      const p = JSON.parse(r.payload_json);
      const srcName = cleanStr(p.source_name);
      const url = validHttpsUrl(p.source_page_url ?? r.source_url);
      if (!srcName || !url || !ALLOWED_EXT_SOURCE_RE.test(srcName)) continue;
      const adirId = cid.slice(5);
      const dedupKey = `${adirId}|${url}`;
      if (seenPair.has(dedupKey)) continue;
      seenPair.add(dedupKey);
      if (!extByChurch.has(adirId)) extByChurch.set(adirId, []);
      extByChurch.get(adirId).push({
        source_name: srcName,
        source_url: url,
        retrieved_at: `${cleanStr(p.checked_at) ?? "2026-12-15"}T00:00:00Z`,
        license_note: "Public church/conference reference link.",
      });
    }
    const externalSources = Object.fromEntries(extByChurch.entries());

    // 4. Non-proprietary GPS distance/pin conflict audit flags (ZERO Google coords, ZERO Place IDs, ZERO Google URLs!)
    const CONFLICT_STATUSES = new Set([
      "DISTANCE_GT_500M",
      "MULTIPLE_MAP_PINS_CONFLICT",
      "MULTIPLE_MAP_LISTINGS_REVIEW",
    ]);
    const mapCandRows = db.prepare("SELECT church_id, payload_json FROM map_candidates ORDER BY church_id").all();
    const churchConflictMap = new Map();
    for (const r of mapCandRows) {
      const cid = cleanStr(r.church_id);
      if (!cid || !cid.startsWith("astr:")) continue;
      const p = JSON.parse(r.payload_json);
      if (!CONFLICT_STATUSES.has(p.comparison_status)) continue;
      const adirId = cid.slice(5);
      const dist = p.distance_m != null && p.distance_m !== "" && Number.isFinite(Number(p.distance_m))
        ? Math.round(Number(p.distance_m))
        : null;
      const prev = churchConflictMap.get(adirId);
      if (!prev || (dist != null && (prev.distance_m == null || dist > prev.distance_m))) {
        churchConflictMap.set(adirId, {
          adventist_directory_id: adirId,
          review_code: "gps_distance_conflict",
          conflict_kind: p.comparison_status,
          distance_m: dist,
        });
      }
    }
    const churchGpsConflicts = Array.from(churchConflictMap.values()).sort((a, b) =>
      a.adventist_directory_id.localeCompare(b.adventist_directory_id)
    );

    return {
      osmEnrichments,
      ccMedia,
      externalSources,
      churchGpsConflicts,
      governanceSummary: {
        google_maps_candidates_excluded: db.prepare("SELECT COUNT(*) AS c FROM map_candidates").get().c,
        non_cc_media_excluded_from_picture_url: skippedNonCc,
        gps_conflict_flags_exported_without_google_coords: churchGpsConflicts.length,
      },
    };
  } finally {
    db.close();
  }
}

function main() {
  const { sourceDir } = parseArgs();
  const churchDb = path.join(sourceDir, "SabatKu_Indonesia_Church_Intelligence_Final_1.0", "indonesia-adventist-churches.sqlite");
  const schoolDb = path.join(sourceDir, "SabatKu_Indonesia_Adventist_Schools_v0.2", "schools.sqlite");
  const instDb = path.join(sourceDir, "SabatKu_Indonesia_Adventist_Institutions_v0.1", "institutions.sqlite");

  for (const p of [churchDb, schoolDb, instDb]) {
    if (!fs.existsSync(p)) {
      throw new Error(`Missing research database: ${p}`);
    }
  }

  const resolveGeo = buildGeoOrgResolver();
  const existingDapodikByNpsn = new Map(
    (fs.existsSync(DAPODIK_FILE) ? readJson(DAPODIK_FILE).schools ?? [] : [])
      .filter((s) => s.npsn)
      .map((s) => [String(s.npsn).trim(), s])
  );
  const { schools, schoolLocationConflicts } = extractSchools(schoolDb, resolveGeo, existingDapodikByNpsn);
  const { enrichments: institutionEnrichments, newInstitutions, excluded: excludedInstitutions, institutionGpsConflicts } = extractInstitutions(instDb, resolveGeo);
  const { osmEnrichments, ccMedia, externalSources, churchGpsConflicts, governanceSummary } = extractChurches(churchDb);

  const output = {
    schema_version: 1,
    generated_at: "2026-12-15T00:00:00Z",
    sources: {
      churches: "SabatKu_Indonesia_Church_Intelligence_Final_1.0",
      schools: "SabatKu_Indonesia_Adventist_Schools_v0.2",
      institutions: "SabatKu_Indonesia_Adventist_Institutions_v0.1",
    },
    governance: {
      excluded_inactive_projects: excludedInstitutions,
      ...governanceSummary,
      rules: [
        "Never replace baseline schools (377) or churches (2,490); strictly merge & enrich.",
        "Zero Google Maps scraped coordinates or Place IDs published in production SQLite.",
        "Only Wikimedia Commons CC BY / CC BY-SA photos populate picture_url with full attribution.",
        "Proyek Rumah Sakit Advent Noelbaki excluded until operational confirmation.",
      ],
    },
    schools,
    institution_enrichments: institutionEnrichments,
    new_institutions: newInstitutions,
    church_osm_enrichments: osmEnrichments,
    church_cc_media: ccMedia,
    church_external_sources: externalSources,
    verification_queue: {
      church_gps_conflicts: churchGpsConflicts,
      school_location_conflicts: schoolLocationConflicts,
      institution_gps_conflicts: institutionGpsConflicts,
    },
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2) + "\n", "utf8");

  console.log("=== Research Enrichment Export Complete ===");
  console.log(`Output: ${OUT_FILE}`);
  console.log(`Schools exported: ${schools.length} (accredited=${schools.filter((s) => s.accreditation).length})`);
  console.log(`Existing institutions enriched: ${Object.keys(institutionEnrichments).length}`);
  console.log(`Net-new active institutions: ${newInstitutions.length} (ABCs=${newInstitutions.filter((i) => i.entity_subtype === "abc_bookstore").length}, excluded=${excludedInstitutions.length})`);
  console.log(`Church OSM building enrichments: ${osmEnrichments.length} (apply_coords=${osmEnrichments.filter((o) => o.apply_coordinates).length})`);
  console.log(`Church Wikimedia CC photos: ${ccMedia.length} churches`);
  console.log(`Church official external source sets: ${Object.keys(externalSources).length} churches`);
  console.log(`Verification queue conflict flags: churches=${churchGpsConflicts.length}, schools=${schoolLocationConflicts.length}, institutions=${institutionGpsConflicts.length}`);
}

main();
