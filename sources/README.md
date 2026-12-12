# Sumber Data & Atribusi (`sabatku-church-data`)

Direktori `sources/raw/` menyimpan berkas ekspor mentah di mesin lokal (diabaikan oleh `.gitignore` agar data mentah pihak ketiga tidak terunggah mentah ke repositori publik).

## Berkas Input Lokal yang Didukung
1. `sources/raw/orgmast-structure.json` — Ekspor *Organizational Structure* (`PeriodId: 2026412`, 992 unit) dari MyReport / OrgMast API.
2. `sources/raw/orgmast-countries.json` — Ekspor *Countries* (268 negara) dari MyReport / OrgMast API.
3. `sources/raw/orgmast-entities-yb.json` — Ekspor *Entities* Yearbook (3.360 entitas global / 117 Indonesia) dari MyReport / OrgMast API.
4. `sources/raw/dapodik-schools-raw.json` atau `.csv` *(opsional lokal)* — Ekspor daftar Sekolah Advent Indonesia dari Kemendikdasmen Dapodik (`dapo.kemendikdasmen.go.id` / `sekolahkita.data.kemendikdasmen.go.id`).

## Atribusi & Kepatuhan Lisensi
- **General Conference Office of Archives, Statistics, and Research (GC ASTR) / OrgMast & Adventist Yearbook:** Sumber otoritatif kode struktur (`StructureId`, `OrgMastCode`, `EntityGuid`) dan institusi Yearbook.
- **Kementerian Pendidikan Dasar dan Menengah RI (Dapodik):** Sumber publik identitas sekolah Indonesia (`NPSN`, jenjang, akreditasi, alamat publik).
- **OpenStreetMap (`© OpenStreetMap contributors`, ODbL):** Sumber terbuka untuk koordinat & lokasi gedung gereja publik.
- **OpenFreeMap (`© OpenFreeMap · OpenMapTiles`):** Vector map tiles yang dirender langsung oleh MapLibre Android SDK di aplikasi SabatKu.
