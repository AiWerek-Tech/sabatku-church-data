/**
 * Indonesian GMAHK local congregation & OSM church display name formatter.
 *
 * Rules:
 * 1. Always preserve the official source name in `name_official` and FTS5/aliases.
 * 2. Display names follow standard Indonesian Adventist convention:
 *    - Church  (CCH): "GMAHK Jemaat <Nama>"
 *    - Company (CCO): "GMAHK Perkumpulan <Nama>"
 *    - Cabang / Cab. SS: "GMAHK Cabang <Nama>" / "GMAHK Cabang SS <Nama>"
 * 3. Strip redundant trailing city/locality names (e.g. "Maima Wamena" -> "GMAHK Jemaat Maima",
 *    "Albatros - Sidoarjo" -> "GMAHK Jemaat Albatros") ONLY when safe:
 *    - Never break generic heads ("Pioneer Nabire", "Sentrum Akelamo", "Wamena Kota", "Ambon Pusat")
 *    - Never break compound geographic names ("Barimba Kuala Kapuas", "Getsemani Lippo Cikarang")
 *    - Never create a display-name collision within the same Conference/Mission
 * 4. Localize English organizational office churches ("Papua Mission Church" -> "GMAHK Jemaat Daerah Misi Papua")
 *    and strip redundant English "Church" / "Seventh-day Adventist Church" suffixes.
 */

const KNOWN_ACRONYMS = new Set([
  "IPH", "UNAI", "UNIMA", "UNKLAB", "USNA", "TS58", "BSI", "JISDAC", "JCC",
  "BKM", "PTMC", "SDA", "SS", "IA", "BTN", "BTP", "KPR", "KM", "GK", "GMAHK",
  "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"
]);

const STANDALONE_GENERIC_REMAINDERS = new Set([
  "pioneer", "pionir", "sentrum", "pusat", "kota", "baru", "lama",
  "timur", "barat", "utara", "selatan", "tengah", "cabang", "pos",
  "jemaat", "perkumpulan", "i", "ii", "iii", "iv", "v", "1", "2", "3",
  "alfa", "omega", "alpha"
]);

const TRAILING_GEO_MODIFIERS = new Set([
  "kuala", "lippo", "kota", "kabupaten", "kab", "pulau", "tanjung", "teluk",
  "gunung", "sungai", "muara", "pasar", "pantai", "danau", "bukit", "desa",
  "kampung", "kecamatan", "jalan", "jl", "km", "perum", "perumahan",
  "komplek", "kompleks", "taman", "villa", "wisma", "lembah", "padang", "air"
]);

const LOWERCASE_DIRECTIONS = new Set(["utara", "selatan", "timur", "barat", "tengah"]);

function cleanSpaces(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeCompareKey(s) {
  return cleanSpaces(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function titleCaseToken(token) {
  if (!token) return token;
  if (token.includes("-")) {
    return token.split("-").map(titleCaseToken).join("-");
  }
  const bare = token.replace(/^[(["']+|[\])"',.;:]+$/g, "");
  if (KNOWN_ACRONYMS.has(bare.toUpperCase())) {
    return token.replace(bare, bare.toUpperCase());
  }
  return token.replace(/[A-Za-zÀ-ÖØ-öø-ÿ]+/, (word) => {
    const upper = word.toUpperCase();
    if (KNOWN_ACRONYMS.has(upper)) return upper;
    return word[0].toUpperCase() + word.slice(1).toLowerCase();
  });
}

function normalizeCasing(text) {
  const s = cleanSpaces(text);
  if (!s) return s;

  // Full ALL-CAPS string (containing at least one 2+ letter word) -> smart Title Case preserving acronyms
  if (s === s.toUpperCase() && /[A-Z]{2,}/.test(s)) {
    return s.split(" ").map(titleCaseToken).join(" ");
  }

  // Minor mixed-case fixes: "El-shaddai" -> "El-Shaddai", trailing lowercase direction "selatan" -> "Selatan"
  return s
    .replace(/\bEl-shaddai\b/g, "El-Shaddai")
    .split(" ")
    .map((word) => (LOWERCASE_DIRECTIONS.has(word) ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}

function extractLocalityCandidates(locality) {
  const raw = cleanSpaces(locality);
  if (!raw) return [];

  const cleaned = raw
    .replace(/,?\s*Indonesia$/i, "")
    .replace(/,?\s*DK-?J$/i, "")
    .replace(/\([^)]*\)/g, " ")
    .trim();

  const out = new Set();
  if (cleaned.length >= 3) out.add(cleaned);

  // Split by " - " or "," to capture city names like "Manokwari Barat - MANOKWARI" -> "MANOKWARI"
  for (const part of cleaned.split(/\s*-\s*|,/)) {
    const p = cleanSpaces(part)
      .replace(/^(Kab\.?|Kabupaten|Kota)\s+/i, "")
      .trim();
    if (p.length >= 3) out.add(p);
  }

  // Sort longest first so multi-word localities strip before single-word subsets
  return [...out].sort((a, b) => b.length - a.length);
}

function tryStripTrailingLocality(coreName, locality) {
  const candidates = extractLocalityCandidates(locality);
  if (candidates.length === 0) {
    return { stripped: coreName, didStrip: false, removedCity: null };
  }

  for (const city of candidates) {
    const escaped = escapeRegExp(city);
    // Pattern 1: "Name - City" or "Name - City Kota"
    const dashRe = new RegExp(`\\s*-\\s*${escaped}(?:\\s+Kota)?$`, "i");
    // Pattern 2: "Name City" (space-separated trailing city token)
    const spaceRe = new RegExp(`\\s+${escaped}$`, "i");

    let candidate = null;
    if (dashRe.test(coreName)) {
      candidate = cleanSpaces(coreName.replace(dashRe, ""));
    } else if (spaceRe.test(coreName)) {
      candidate = cleanSpaces(coreName.replace(spaceRe, ""));
    }

    if (!candidate || candidate === coreName) continue;
    if (candidate.length < 3) continue;

    // Guard 1: Remainder cannot be a generic standalone word (e.g. "Pioneer", "Sentrum", "Pusat")
    if (STANDALONE_GENERIC_REMAINDERS.has(candidate.toLowerCase())) continue;

    // Guard 2: Remainder cannot end with a geographic modifier (e.g. "Barimba Kuala", "Getsemani Lippo")
    const words = candidate.split(/\s+/);
    const lastWord = words[words.length - 1].toLowerCase().replace(/[^a-z0-9]/g, "");
    if (TRAILING_GEO_MODIFIERS.has(lastWord)) continue;

    // Guard 3: Don't strip if candidate ends with a dangling punctuation or preposition
    if (/\b(di|ke|dari|dan|&|-)$/i.test(candidate)) continue;

    return { stripped: candidate, didStrip: true, removedCity: city };
  }

  return { stripped: coreName, didStrip: false, removedCity: null };
}

/**
 * Formats a single congregation name into canonical Indonesian SabatKu display style.
 */
export function analyzeCongregationName({
  nameOfficial,
  entitySubtype = "church",
  locality = null,
  parentOrg = null
}) {
  const raw = cleanSpaces(nameOfficial);
  const isCompany = String(entitySubtype ?? "").toLowerCase() === "company";
  const defaultPrefix = isCompany ? "GMAHK Perkumpulan" : "GMAHK Jemaat";

  if (!raw) {
    return {
      prefix: defaultPrefix,
      baseWithCity: "",
      baseWithoutCity: "",
      didStripCity: false,
      removedCity: null,
      displayName: defaultPrefix
    };
  }

  // Case 1: Organization Office Church (e.g. "Papua Mission Church" -> "GMAHK Jemaat Daerah Misi Papua")
  if (parentOrg && parentOrg.name) {
    const normRaw = raw.toLowerCase().replace(/\s*&\s*/g, " and ");
    const normOrgEn = cleanSpaces(parentOrg.name).toLowerCase().replace(/\s*&\s*/g, " and ");
    if (normRaw === normOrgEn || normRaw === `${normOrgEn} church` || normRaw === `${normOrgEn} sda church`) {
      const indonesianOrgName = cleanSpaces(parentOrg.name_id ?? parentOrg.name);
      return {
        prefix: defaultPrefix,
        baseWithCity: indonesianOrgName,
        baseWithoutCity: indonesianOrgName,
        didStripCity: false,
        removedCity: null,
        displayName: `${defaultPrefix} ${indonesianOrgName}`
      };
    }
  }

  let prefix = defaultPrefix;
  let core = raw;

  // Case 2: Detect existing Indonesian / Adventist prefixes cleanly (zero doubling!)
  if (/^GMAHK\s+Cabang\s+SS\.?\s+/i.test(core)) {
    prefix = "GMAHK Cabang SS";
    core = core.replace(/^GMAHK\s+Cabang\s+SS\.?\s+/i, "");
  } else if (/^GMAHK\s+Cabang\s+/i.test(core)) {
    prefix = "GMAHK Cabang";
    core = core.replace(/^GMAHK\s+Cabang\s+/i, "");
  } else if (/^GMAHK\s+Perkumpulan\s+/i.test(core)) {
    prefix = "GMAHK Perkumpulan";
    core = core.replace(/^GMAHK\s+Perkumpulan\s+/i, "");
  } else if (/^GMAHK\s+Jemaat\s+/i.test(core)) {
    prefix = "GMAHK Jemaat";
    core = core.replace(/^GMAHK\s+Jemaat\s+/i, "");
  } else if (/^GMAHK\s+/i.test(core)) {
    prefix = defaultPrefix;
    core = core.replace(/^GMAHK\s+/i, "");
  } else if (/^Cab\.?\s*SS\.?\s+/i.test(core)) {
    prefix = "GMAHK Cabang SS";
    core = core.replace(/^Cab\.?\s*SS\.?\s+/i, "");
  } else if (/^Cab\.?\s+/i.test(core)) {
    prefix = "GMAHK Cabang";
    core = core.replace(/^Cab\.?\s+/i, "");
  } else if (/^Cabang\s+SS\.?\s+/i.test(core)) {
    prefix = "GMAHK Cabang SS";
    core = core.replace(/^Cabang\s+SS\.?\s+/i, "");
  } else if (/^Cabang\s+/i.test(core)) {
    prefix = "GMAHK Cabang";
    core = core.replace(/^Cabang\s+/i, "");
  } else if (/^Perkumpulan\s+/i.test(core)) {
    prefix = "GMAHK Perkumpulan";
    core = core.replace(/^Perkumpulan\s+/i, "");
  } else if (/^Jemaat\s+/i.test(core)) {
    prefix = "GMAHK Jemaat";
    core = core.replace(/^Jemaat\s+/i, "");
  } else if (/^Gereja\s+(?:Masehi\s+)?Adven(?:t)?(?:\s+Hari\s+Ketujuh?)?(?:\s+Masehi)?/i.test(core)) {
    // OSM church names like "Gereja Masehi Advent Hari Ketuju Jemaat Tambun", "GEREJA ADVENT HARI KETUJUH NAIKOU"
    const remainder = cleanSpaces(
      core
        .replace(/^Gereja\s+(?:Masehi\s+)?Adven(?:t)?(?:\s+Hari\s+Ketujuh?)?(?:\s+Masehi)?/i, "")
        .replace(/^\s*Jemaat\s+/i, "")
    );
    if (!remainder || /^(masehi|advent|hari ketujuh?)$/i.test(remainder)) {
      // Unnamed generic OSM building -> return clean Indonesian generic name without awkward "GMAHK Jemaat"
      return {
        prefix: "",
        baseWithCity: "Gereja Masehi Advent Hari Ketujuh",
        baseWithoutCity: "Gereja Masehi Advent Hari Ketujuh",
        didStripCity: false,
        removedCity: null,
        displayName: "Gereja Masehi Advent Hari Ketujuh"
      };
    }
    prefix = defaultPrefix;
    core = remainder;
  }

  // Case 3: Clean English "Seventh-day Adventist Church" / "SDA Church" / "Church" / org-name tokens
  core = core
    .replace(/\(\s*Jakarta International Seventh-day Adventist Church\s*\)/i, "(Jakarta International)")
    .replace(/\s+Seventh-day Adventist Church$/i, "")
    .replace(/\s+SDA Church$/i, "")
    .replace(/\s+Church\s+(\([^)]+\))$/i, " $1")
    .replace(/\s+Church(\s+-\s+)/i, "$1")
    .replace(/\s+Church$/i, "")
    .replace(/\bJakarta[- ]Banten Conference\b/i, "Konferens Jakarta-Banten");

  core = normalizeCasing(core);

  const { stripped, didStrip, removedCity } = tryStripTrailingLocality(core, locality);
  const baseWithCity = core;
  const baseWithoutCity = didStrip ? stripped : core;

  return {
    prefix,
    baseWithCity,
    baseWithoutCity,
    didStripCity: didStrip,
    removedCity,
    displayName: prefix ? `${prefix} ${baseWithoutCity}` : baseWithoutCity
  };
}

/**
 * Convenience wrapper for single-record formatting (unit tests & standalone OSM formatting).
 */
export function formatIndonesianCongregationName(opts) {
  const res = analyzeCongregationName(opts);
  if (opts.allowCityStrip === false) {
    return res.prefix ? `${res.prefix} ${res.baseWithCity}` : res.baseWithCity;
  }
  return res.displayName;
}

/**
 * Two-pass batch formatter with same-Conference/Mission collision guard.
 * Ensures stripping a trailing city NEVER creates duplicate display names within the same parent field
 * (e.g. "Lambang Kuning" vs "Lambang Kuning Probolinggo", "Lewet" vs "Lewet Amurang",
 * "Filadelfia - Balikpapan" vs "Filadelfia - Samarinda").
 */
export function applyCongregationDisplayNames(congregations, orgByStructureId) {
  const analyses = congregations.map((c) => {
    const parentOrg = orgByStructureId?.get(c.parent_structure_id) ?? null;
    return analyzeCongregationName({
      nameOfficial: c.name_official ?? c.name,
      entitySubtype: c.entity_subtype,
      locality: c.locality_village,
      parentOrg
    });
  });

  // Pass 1: Count base keys per parent_structure_id to detect any collision or shared dash-prefix
  const fieldKeyCounts = new Map();
  const fieldDashHeadCounts = new Map();

  for (let i = 0; i < congregations.length; i++) {
    const c = congregations[i];
    const a = analyses[i];
    const fieldId = c.parent_structure_id;

    const strippedKey = `${fieldId}|${normalizeCompareKey(a.baseWithoutCity)}`;
    fieldKeyCounts.set(strippedKey, (fieldKeyCounts.get(strippedKey) ?? 0) + 1);

    // Also register the full baseWithCity if different, so an unstripped sibling blocks stripping
    const fullKey = `${fieldId}|${normalizeCompareKey(a.baseWithCity)}`;
    if (fullKey !== strippedKey) {
      fieldKeyCounts.set(fullKey, (fieldKeyCounts.get(fullKey) ?? 0) + 1);
    }

    // Track head before " - " (e.g. "Filadelfia" from "Filadelfia - Balikpapan" & "Filadelfia - Samarinda")
    if (a.baseWithCity.includes(" - ")) {
      const head = normalizeCompareKey(a.baseWithCity.split(" - ")[0]);
      if (head.length >= 3) {
        const dashHeadKey = `${fieldId}|${head}`;
        fieldDashHeadCounts.set(dashHeadKey, (fieldDashHeadCounts.get(dashHeadKey) ?? 0) + 1);
      }
    }
  }

  // Pass 2: Pick stripped name ONLY when collision-free in the same Conference/Mission
  let strippedCount = 0;
  let collisionGuardedCount = 0;

  for (let i = 0; i < congregations.length; i++) {
    const c = congregations[i];
    const a = analyses[i];
    const fieldId = c.parent_structure_id;

    let chosenBase = a.baseWithoutCity;
    if (a.didStripCity) {
      const strippedKey = `${fieldId}|${normalizeCompareKey(a.baseWithoutCity)}`;
      const count = fieldKeyCounts.get(strippedKey) ?? 0;
      const dashCount = a.baseWithCity.includes(" - ")
        ? (fieldDashHeadCounts.get(`${fieldId}|${normalizeCompareKey(a.baseWithCity.split(" - ")[0])}`) ?? 0)
        : 0;

      if (count > 1 || dashCount > 1) {
        chosenBase = a.baseWithCity;
        collisionGuardedCount++;
      } else {
        strippedCount++;
      }
    }

    const displayName = a.prefix ? `${a.prefix} ${chosenBase}` : chosenBase;
    c.name = displayName;

    // Ensure original official name is always retained as searchable alias when it differs from display name
    const official = cleanSpaces(c.name_official);
    if (!Array.isArray(c.aliases)) c.aliases = [];
    if (official && official !== displayName && !c.aliases.some((al) => al.alias_name === official)) {
      c.aliases.push({ alias_name: official, alias_type: "official_directory" });
    }
  }

  return { strippedCount, collisionGuardedCount };
}
