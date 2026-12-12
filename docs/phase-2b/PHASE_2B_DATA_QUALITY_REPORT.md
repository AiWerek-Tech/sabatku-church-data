# PHASE 2B — DATA QUALITY REPORT (EIUC UNION INTEGRATED)

**Tanggal:** 2026-12-13  
**Database:** `dist/country-ID.db` (`2.764.800` bytes raw · `577.749` bytes `.db.gz`)

---

## 1. Validasi Integritas SQLite & Kepatuhan Data

| Pemeriksaan | Hasil | Bukti |
|---|---|---|
| `PRAGMA integrity_check` | **PASS** | `ok` |
| `PRAGMA foreign_key_check` | **PASS** | `0` pelanggaran FK |
| SHA-256 `manifest.json` vs `country-ID.db.gz` & `.db` | **PASS** | Cocok 100% |
| Struktur Indonesia 2026 | **PASS** | `3` Uni (`WIUM`, `EIUC`, `WEIN`) + `24` Daerah |
| Koordinat centroid negara / `(0,0)` / luar batas RI | **PASS** | `0` record |
| Penandaan akurasi koordinat (`coord_precision` & `shared_coord_count`) | **PASS** | Membedakan `exact_building`, `directory_single`, `directory_shared`, dan `none` |
| Duplikasi NPSN Dapodik & `EntityID` | **PASS** | `0` duplikat pada `331` NPSN dan `1.230` ID EIUC |
| Data pribadi (nomor HP / email pribadi jemaat) | **PASS** | `0` `phone_public` pada `1.196` jemaat (`congregationPhones === 0`) |

## 2. Kualitas Koordinat & Penandaan Titik Bersama (`EIUC`)
Sesuai temuan paket EIUC, `coord_precision` dan `shared_coord_count` disimpan eksplisit di tabel `entities`:
- `exact_building` (`shared_coord_count = 1`): koordinat gedung terverifikasi dari OSM (termasuk `Imandi` dan `Modomang` yang di-upgrade dari titik bersama ke titik gedung OSM).
- `directory_single`: titik tunggal alamat dari direktori resmi (`417` jemaat `church` + institusi).
- `directory_shared`: titik geocoding alamat/kantor yang dipakai bersama oleh beberapa jemaat (`319` jemaat `church` — ditandai agar UI peta menampilkannya sebagai perkiraan lokasi, bukan pin presisi bangunan).
- `none`: jemaat tanpa koordinat (`416` jemaat `church`+`company`, dibiarkan `NULL` agar tidak menampilkan koordinat fiktif).

## 3. Distribusi Jemaat Saat Ini per Uni (Pasca Integrasi EIUC)

| Uni | Kode OrgMast | Jemaat di DB | Ber-GPS | Status Wilayah |
|---|---|---:|---:|---|
| **East Indonesia Union Conference** | `EIUC` (`13408`) | **`1.182`** (`1.176` resmi + `6` OSM) | **`766`** | **100% SELESAI** (13 Daerah penuh terisi) |
| **Central Indonesia Union Mission** | `WIUM` (`13131`) | `8` (OSM baseline) | `8` | **Menunggu paket WIUM/CIUM** |
| **West Indonesia Union Mission** | `WEIN` (`1012194`) | `6` (OSM baseline) | `6` | **Menunggu paket WIUM/WEIN** |
| **TOTAL INDONESIA** | **3 Uni** | **`1.196`** | **`780`** | **EIUC siap uji · Nasional menunggu CIUM & WIUM** |

Rincian lengkap per 24 Daerah tersimpan di [coverage-report.json](./reports/coverage-report.json).
