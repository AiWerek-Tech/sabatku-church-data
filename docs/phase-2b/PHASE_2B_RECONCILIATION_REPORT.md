# PHASE 2B — RECONCILIATION REPORT

**Tanggal:** 2026-12-12  
**Engine:** `reconcileCongregations()` pada [import-adventist-directory.mjs](../../scripts/import-adventist-directory.mjs) & [build-directory-db.mjs](../../scripts/build-directory-db.mjs)

---

## 1. Hirarki & Prioritas Sumber Jemaat (Direvisi Sesuai Koreksi Phase 2B)

1. **Prioritas #1 — Master Organisasi:** OrgMast `structure-current.json` (`PeriodId: 2026412`, 992 unit global, 3 Uni & 24 Daerah Indonesia) + kamus resmi 75 tipe (`orgmast-entity-types-official.json`).
2. **Prioritas #2 — Master Jemaat Lokal:** `data/countries/ID/adventist-directory-congregations.json` (Adventist Organizational Directory / OrgMast Authenticated ACMS API).
3. **Prioritas #3 — Jemaat Kurasi Terverifikasi:** `data/countries/ID/curated-churches.json` (mempertahankan UUID/ID kanonis existing seperti `ent:id:irjm:sogokmo` yang ditautkan ke `adventist_directory_id = 149019`).
4. **Prioritas #4 — Pengayaan Geografis Bangunan (Non-Destruktif):** `data/countries/ID/osm-churches.json` (OpenStreetMap ODbL) — hanya menempelkan koordinat bangunan & `building_osm_id` apabila cocok kuat pada `parent_structure_id` yang sama dan nama ternormalisasi identik; objek OSM yang belum memiliki pasangan resmi tetap dipertahankan terpisah sebagai kandidat bangunan (`verification_status = 'osm_unverified'`) tanpa menghapus data existing.

## 2. Aturan Pemetaan Organisasi (Stage D)
- Setiap jemaat dari Adventist Directory dicocokkan **ketat via `AdmFieldID`** (mis. `IRJM` → `org:13410` Papua Mission, `PATE` → `org:180274` Papua Tengah Mission, `PABD` → `org:180273` Papua Barat Daya Mission, `JAKC` → `org:13132`, `SSUM` → `org:13135`) atau nama resmi field terhadap `organizations.json`.
- Relasi `GC (org:10010) → SSD (org:13370) → Union (org:13131 / 13408 / 1012194) → Field` diturunkan otomatis dari `tree_path` OrgMast — **tidak menebak organisasi gerejawi dari batas provinsi pemerintahan**.
- Entitas yang `AdmFieldID`-nya tidak ditemukan dicatat ke `unresolved_orgs` pada `duplicate-conflict-report.json` untuk tinjauan manual.

## 3. Verifikasi Kasus Khusus `GMAHK Jemaat Sogokmo`
- **Canonical ID Existing Dipertahankan:** `ent:id:irjm:sogokmo` (tidak menciptakan entitas kedua).
- **External ID Resmi Tertaut:** `source_system = 'adventist_directory_id'`, `external_id = '149019'`.
- **Detail Terverifikasi:** `name_official = 'Sogokmo'`, `orgmast_type_code = 'CCH'`, `entity_subtype = 'church'`, `parent_org_id = 'org:13410'` (`IRJM` Papua Mission), `union_org_id = 'org:13408'` (`EIUC`), `division_org_id = 'org:13370'` (`SSD`), `locality_village = 'Sogokmo'`, `district_kecamatan = 'Wamena'`, `published_membership_count = 130` (`membership_period = 'directory_snapshot_2026-12-12'`, bersifat angka tampilan direktori, bukan keanggotaan real-time).

## 4. Preservasi Data Sekolah & Institusi Existing
- **Sekolah Advent Indonesia:** `377` entitas tetap 100% utuh (`69` OrgMast Yearbook + `331` Kemendikdasmen Dapodik dengan `23` merge bersih dan `0` false merge).
- **Institusi Kesehatan, Media, Penerbitan:** `21` entitas (`17` kesehatan/penerbangan misi, `3` media, `1` penerbitan IPH) tetap 100% utuh.
