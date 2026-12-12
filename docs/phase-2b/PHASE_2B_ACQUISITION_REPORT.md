# PHASE 2B — ACQUISITION REPORT (EIUC 100% + WIUM 88.64% · WEIN PENDING)

**Tanggal:** 2026-12-13  
**Status Phase 2B:** **`PARTIAL — EIUC 100% (1.230) & WIUM 722/722 daftar (640 terverifikasi + 82 tertunda) · WEIN MENUNGGU`**

---

## 1. Statistik Aktual Akuisisi per Uni

| Uni | Berkas Sumber | Total Entitas | Profil Terverifikasi | Profil Tertunda (`partial`) | Gereja (`CCH`) | Kelompok (`CCO`) | Total Jemaat |
|---|---|---:|---:|---:|---:|---:|---:|
| **EIUC** (`13408`) | `EIUC_1230.json` | `1.230` | `1.230` (100%) | `0` | `1.121` | `55` | **`1.176`** |
| **WIUM / CIUM** (`13131`) | `WIUM_722.json` | `722` | `640` (88.64%) | `82` | `496` | `184` | **`680`** |
| **WEIN / WIUM Barat** (`1012194`) | *Menunggu paket* | `0` | `0` | — | — | — | `0` *(5 OSM baseline)* |
| **TOTAL RESMI TERIMPOR** | **2 dari 3 Uni** | **`1.952`** | **`1.870`** | **`82`** | **`1.617`** | **`239`** | **`1.856`** |

## 2. Pengayaan Organisasi, Institusi & Database Gabungan (`country-ID.db.gz`)
- **Total entitas unik dalam `country-ID.db`:** **`2.271`** (`738.5 KB` `.db.gz` · `3.56 MB` raw SQLite FTS5)
  - **Gereja & Jemaat Lokal (`church`):** **`1.872`** (`1.856` resmi Adventist Directory [`1.774` `official` + `82` `partial` WIUM] + `16` OSM non-duplikat; `8` duplikat OSM dieliminasi/disatukan termasuk `4` jemaat yang di-upgrade ke koordinat gedung eksak OSM).
  - **Sekolah Advent (`school`):** **`377`** (100% utuh; `0` duplicate NPSN; `72` institusi Yearbook lintas EIUC + WIUM diperkaya alamat/kontak/GPS resmi).
  - **Kesehatan (`health`), Media (`media`), Penerbitan (`publishing`), Lainnya (`other`):** `17` + `3` + `1` + `1` (*Adventist English Conversation School* `31683`).
- **Pemetaan `region_id` (514 kab/kota):** **`1.595 / 1.856` (`85.9%`)** jemaat resmi terpetakan otomatis.
- **Privasi:** `0` nomor HP/email pribadi pada seluruh `1.872` jemaat publik.
