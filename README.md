# SabatKu Church & School Directory Data (`sabatku-church-data`)

Repositori resmi pipeline data publik untuk **SabatKu Connect v3.0** — menyediakan paket database offline **SQLite + FTS5** yang didistribusikan melalui **GitHub Pages** (`public/manifest.json`) dan **GitHub Releases** (`country-ID.db.gz`, `core-org-global.db.gz`) dengan biaya infrastruktur tambahan **Rp0**.

## Cakupan Master Database Indonesia (3/3 Uni Lengkap — 100% Terverifikasi)

| Uni (Tampilan UI SabatKu) | Kode Backend | Organisasi | Gereja (`CCH`) | Perkumpulan (`CCO`) | Total Jemaat Resmi |
|---|---|---:|---:|---:|---:|
| **Uni Konferens Indonesia Kawasan Timur (`EIUC/UKIKT`)** | `EIUC` (`13408`) | 14 | 1.121 | 55 | **1.176** |
| **Uni Indonesia Kawasan Tengah (`CIUM/UIKT`)** | `WIUM` (`13131`) | 8 | 496 | 184 | **680** |
| **Uni Indonesia Kawasan Barat (`WIUM/UIKB`)** | `WEIN` (`1012194`) | 5 | 484 | 139 | **623** |
| **TOTAL NASIONAL** | **3 Uni · 24 Daerah** | **27** | **2.101** | **378** | **2.479** |

- **Total Entitas `country-ID.db`:** **`2.889`** (`2.490` gereja/jemaat, `377` sekolah Advent Dapodik + Yearbook, `17` RS/klinik/penerbangan, `3` media, `1` penerbit IPH, `1` lembaga bahasa) + **`992`** organisasi global + **`251`** negara + indeks FTS5 offline.
- **Paket Negara Tambahan (Bahasa Inggris Resmi — On-Demand):**
  - **Malaysia (`country-MY.db.gz`):** **`502`** entitas (`496` jemaat [`427` Church + `69` Company] + `4` sekolah/kolej + `1` Penang Adventist Hospital + `1` Home Health Education Service) di bawah `Malaysia Union Mission` (`5` organisasi).
  - **Timor-Leste (`country-TL.db.gz`):** **`4`** jemaat (`Fomento I`, `Lospalos`, `Timor-Leste Mission`, `Uma Tolu`) di bawah `Timor-Leste Mission` (`SSD`).
- **Ukuran Paket Unduhan:** `country-ID.db.gz` **~967 KB**, `country-MY.db.gz` **~245 KB**, `country-TL.db.gz` **~126 KB**, `core-org-global.db.gz` **~125 KB**.
- **Endpoint Distribusi Publik (setelah dipublikasikan):**
  - Manifest (GitHub Pages): `https://aiwerek-tech.github.io/sabatku-church-data/manifest.json`
  - Paket SQLite (GitHub Releases): `https://github.com/AiWerek-Tech/sabatku-church-data/releases/download/directory-<YYYY.MM.DD>/country-ID.db.gz`

## Prinsip Tata Kelola, Lokalisasi & Privasi
- **Publik Saja (Zero PII):** Repositori ini tidak pernah menyimpan UID Firebase, email pengguna, nomor HP pribadi jemaat lokal, data keanggotaan individu, atau data anak.
- **Standar Penamaan UI Indonesia:**
  - Singkatan 3 Uni UI: **`EIUC/UKIKT`**, **`CIUM/UIKT`**, **`WIUM/UIKB`** (kode backend OrgMast `EIUC`, `WIUM`, `WEIN` tetap utuh).
  - Seluruh 29 unit organisasi terkait Indonesia memiliki `name_id` berbahasa Indonesia bersih (contoh: `Papua Mission` → **`Daerah Misi Papua`**).
  - Nama tampilan jemaat mengikuti format **`GMAHK Jemaat <Nama>`** / **`GMAHK Perkumpulan <Nama>`** / **`GMAHK Cabang [SS] <Nama>`**, sementara `name_official` tetap dipertahankan di kolom khusus dan indeks pencarian FTS5.
- **Sumber Terverifikasi & Atribusi:**
  - **GC ASTR / OrgMast, Adventist Organizational Directory & Adventist Yearbook**
  - **Kemendikdasmen Dapodik** (Sekolah Advent Indonesia: `TK/PAUD`–`PT`, NPSN, akreditasi)
  - **OpenStreetMap (`ODbL`)** (`© OpenStreetMap contributors`)
  - **OpenFreeMap / OpenMapTiles** (dirender di aplikasi Android melalui MapLibre SDK)

## Perintah Utama (Node.js >= 22.5 / Node 24, 0 npm dependencies)
```bash
# 1. Normalisasi ekspor resmi OrgMast (memerlukan sources/raw/*.json lokal)
npm run normalize:orgmast

# 2. Impor paket 3 Uni resmi (EIUC, WIUM, WEIN)
npm run import:unions

# 3. Bangun database offline SQLite FTS5 + kompresi .db.gz + public/manifest.json
npm run build:id

# 4. Validasi integritas database, lokalisasi & kualitas data
npm run validate

# 5. Jalankan seluruh pengujian otomatis (8/8 tests)
npm test
```

## Panduan Publikasi GitHub
Lihat panduan lengkap publikasi ke GitHub Pages & GitHub Releases di [docs/GITHUB_PUBLISHING_GUIDE.md](docs/GITHUB_PUBLISHING_GUIDE.md).
