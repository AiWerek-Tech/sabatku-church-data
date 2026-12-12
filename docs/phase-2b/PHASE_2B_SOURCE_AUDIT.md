# PHASE 2B — SOURCE AUDIT REPORT

**Tanggal Audit:** 2026-12-12  
**Repositori:** `sabatku-church-data`  
**Status Keseluruhan Akuisisi Otomatis Jemaat Lokal:** **`BLOCKED`** *(Cloudflare anti-bot challenge pada portal web + HTTP 403 akses ACMS pada OrgMast API anonim)*

---

## 1. Ringkasan Audit Seluruh Sumber Resmi GC ASTR & Pendukung

| Sumber | Endpoint Diuji | HTTP Status | `robots.txt` / Kebijakan | Status Akses Otomatis (Non-Bypass) | Catatan Teknis Aktual |
|---|---|---:|---|---|---|
| **Adventist Organizational Directory** | `default.aspx?CtryCode=ID&EntityType=C&PageIndex=0`, `PageIndex=89`, `EntityType=CCH`, `ViewAdmFieldSubEntities.aspx?AdmFieldID=IRJM`, `ViewEntity.aspx?EntityID=149019` | `403 Forbidden` | `robots.txt` (`200 OK`): `Content-Signal: search=yes,ai-train=no,use=reference`, `Allow: /` | **`BLOCKED`** | Semua 5 URL mengembalikan `<title>Just a moment...</title>` (**Cloudflare Managed Challenge / Turnstile**). Dilarang melewati CAPTCHA/anti-bot gate. |
| **OrgMast Data API (Swagger & Public Lookups)** | `orgmast.adventist.info/swagger/v1/swagger.json`, `/api/orgmast/lookups/entity-types`, `/api/orgmast/period-structure`, `/api/orgmast/country-instances/current`, `/api/orgmast/beta/boundaries/all-world/member-of` | `200 OK` | Tidak ada `robots.txt` (`404`); dokumentasi Swagger publik (54 endpoint) | **`OPEN`** | Kamus resmi **75 `EntityTypeCode`** berhasil diimpor (`C=136.932`, `CCH=93.673`, `CCO=42.683`, `CG=573`, seluruhnya `offSrc: "ACMS"`). API boundary `member-of` juga terbuka (`200 OK`) dan tepat memetakan Wamena ke `SSD → EIUC → IRJM`. |
| **OrgMast Data API (Local Congregations `offSrc=ACMS`)** | `/api/orgmast/entity-lookup/149019` (Sogokmo), `/api/orgmast/entity-lookup?BaseOrgUnitId=13410&EntityTypeFilter=C&YbOnly=false` | `403 Forbidden` / `totalCount: 0` | Memerlukan autentikasi peran ASTR | **`BLOCKED` (Auth Required)** | `/entity-lookup/149019` mengembalikan pesan resmi: `{"error":{"code":"You do not have access to this entity {id}."}}`. Akses anonim hanya mengeluarkan entitas `offSrc: "YB"` (Yearbook). |
| **MyReport DataExports** | `myreport.adventist.info/OrgMast/DataExports` | `200 OK` (HTML UI) | `robots.txt`: `User-agent: * / Disallow: /` | **`RESTRICTED`** | Ekspor manual browser untuk `Entities` (`YB Only = False` maupun `True`) terbukti 100% identik: `3.360` entitas `YB` (`117` Indonesia, `0` jemaat lokal). |
| **Adventist Locator** | `www.adventistlocator.org/` | `403 Forbidden` | `robots.txt`: `Disallow:` + Sitemap | **`BLOCKED`** | Mengembalikan `<title>Just a moment...</title>` (Cloudflare Challenge). |
| **Adventist Yearbook** | `www.adventistyearbook.org/entity?EntityID=13410`, `13408` | `403 Forbidden` | `robots.txt`: `Content-Signal: search=yes,ai-train=no,use=reference` | **`BLOCKED`** | Beranda `200 OK`, tetapi halaman entitas mengembalikan Cloudflare Challenge (`403`). |
| **Adventist World Statistics** | `www.adventiststatistics.org/` | `403 Forbidden` | `robots.txt` (`200 OK`) | **`BLOCKED`** | Mengembalikan `<title>Attention Required! | Cloudflare</title>`. |
| **Kemendikdasmen Dapodik (Sekolah)** | API publik data sekolah Indonesia | `200 OK` | Data publik registri sekolah RI (NPSN) | **`OPEN`** | `331` Sekolah Advent Indonesia berhasil diambil, dibersihkan, dan direkonsiliasi dengan `69` sekolah Yearbook. |
| **OpenStreetMap (Overpass & Nominatim)** | `overpass-api.de`, `maps.mail.ru`, `nominatim.openstreetmap.org` | `200 OK` | **ODbL 1.0** (wajib atribusi `© OpenStreetMap contributors`) | **`OPEN` (Secondary Only)** | Digunakan **khusus** sebagai pengayaan koordinat bangunan fisik gereja (`building_osm_id`), **bukan** pengganti daftar jemaat resmi Adventist Directory. |

---

## 2. Analisis Izin Distribusi & Langkah Resmi Pembukaan Blokir (Unblock Path)

1. **Mengapa `adventistdirectory.org` dan `orgmast.adventist.info` terkunci untuk jemaat lokal?**
   - General Conference **Office of Archives, Statistics, and Research (ASTR)** mengelola Master Organizational Database (MOD / OrgMast).
   - Data jemaat lokal (`offSrc = "ACMS"`) pada OrgMast API secara eksplisit memerlukan autentikasi / token izin ASTR, sedangkan antarmuka web publik `adventistdirectory.org` dilindungi Cloudflare Turnstile untuk mencegah scraping massal tanpa izin.
2. **Jalur Resmi untuk Menyelesaikan Akuisisi 2.245 Jemaat Indonesia (Tanpa Bypass):**
   - **Jalur #1 (Paling Direkomendasikan):** Mengajukan permohonan akses API resmi / ekspor dataset jemaat Indonesia ke **GC ASTR** (atau melalui koordinasi **SSD / CIUM / EIUC / WIUM** di Indonesia) untuk memperoleh `ORGMAST_API_TOKEN` atau ekspor JSON/CSV resmi. Begitu token atau file JSON/CSV tersedia, jalankan:
     ```bash
     ORGMAST_API_TOKEN=<token> node scripts/import-adventist-directory.mjs --from-orgmast-api
     # atau
     node scripts/import-adventist-directory.mjs --from-json sources/raw/astr-indonesia-congregations.json
     ```
   - **Jalur #2 (Ekspor Terotorisasi dari Halaman Publik):** Jika pemilik proyek memperoleh izin tertulis pemanfaatan dari pengelola direktori dan menyimpan halaman daftar resmi secara manual di browser terautentikasi ke folder lokal (mis. `sources/raw/adir-html/`), jalankan:
     ```bash
     node scripts/import-adventist-directory.mjs --from-html-dir sources/raw/adir-html
     ```
3. **Kewajiban Lisensi ODbL untuk OpenStreetMap:**
   - Seluruh koordinat yang berasal dari OpenStreetMap dicatat provenance-nya pada tabel `entity_sources` dan kolom terpisah `building_osm_id`, dengan atribusi eksplisit `© OpenStreetMap contributors (ODbL 1.0)` di `public/manifest.json` dan aplikasi.
