# PHASE 2B — TEST EVIDENCE (EIUC UNION INTEGRATED)

**Tanggal:** 2026-12-13  
**Runtime:** Node.js `v24.14.1` (`node:sqlite`, `node:test`)

---

## Hasil Aktual Pengujian (`7/7 PASS`, `0 FAIL`)

| Suite | Kasus Uji | Hasil |
|---|---|---|
| `tests/directory-pipeline.test.mjs` | `country-ID.db contains verified 2026 Indonesia 3-Union / 24-Field OrgMast hierarchy` | **PASS** |
| `tests/directory-pipeline.test.mjs` | `FTS5 offline search finds Papua church Sogokmo, UNAI abbreviation, and typo-fixed West Kalimantan Academy` | **PASS** |
| `tests/directory-pipeline.test.mjs` | `reconciliation merges Cimindi accurately without false-merging Bandung Academy and upgrades union parents to conference/mission level` | **PASS** |
| `tests/phase2b-directory-adapter.test.mjs` | `detects Cloudflare challenge / blocked HTML without attempting bypass` | **PASS** |
| `tests/phase2b-directory-adapter.test.mjs` | `parses Adventist Directory search HTML dynamically including Total Matches, Next pagination, EntityID & AdmFieldID` | **PASS** |
| `tests/phase2b-directory-adapter.test.mjs` | `reconciles congregations against OrgMast 3 Unions, preserves Sogokmo canonical ID, deduplicates, and enriches OSM non-destructively` | **PASS** |
| `tests/phase2b-directory-adapter.test.mjs` | `country-ID.db contains all 1,176 verified EIUC congregations, preserves Sogokmo canonical ID, and strips local PII` | **PASS** |

## Bukti Verifikasi 8 Sampel Papua Langsung dari `dist/country-ID.db`

| Sampel | Canonical ID | Jenis | Daerah Induk (`AdmFieldID`) | Region (`indonesia-regions.json`) | Anggota Tampilan | GPS / Presisi |
|---|---|---|---|---|---:|---|
| **Sogokmo** | `ent:id:irjm:sogokmo` (`149019`) | `Church (CCH)` | `Papua Mission (IRJM)` | `papua-pegunungan/kabupaten-jayawijaya` | `130` | `null` (`none`) |
| **Yaleskomo** | `adir:157324` | `Church (CCH)` | `Papua Mission (IRJM)` | `papua-pegunungan/kabupaten-jayawijaya` | `21` | `null` (`none`) |
| **Abepura** | `adir:153296` | `Church (CCH)` | `Papua Mission (IRJM)` | `papua/kabupaten-jayapura` | `369` | `-2.602647, 140.640518` (`directory_single`) |
| **Yabasow** | `adir:149010` | `Church (CCH)` | `Papua Mission (IRJM)` | `papua/kabupaten-jayapura` | `72` | `-2.56147, 140.711105` (`directory_shared`) |
| **Yakonde** | `adir:149024` | `Church (CCH)` | `Papua Mission (IRJM)` | `papua/kabupaten-jayapura` | `85` | `-2.580842, 140.37915` (`directory_single`) |
| **Air Mandidi** | `adir:154419` | `Church (CCH)` | `Papua Tengah Mission (PATE)` | `papua-tengah/kabupaten-nabire` | `73` | `-3.35856, 135.501495` (`directory_shared`) |
| **Sorido Biak** | `adir:152794` | `Church (CCH)` | `Papua Tengah Mission (PATE)` | `papua/kabupaten-biak-numfor` | `54` | `-1.177122, 136.069855` (`directory_single`) |
| **Yordan Sorong** | `adir:147829` | `Church (CCH)` | `Papua Barat Daya Mission (PABD)` | `papua-barat-daya/kabupaten-sorong` | `105` | `-0.895617, 131.33284` (`directory_single`) |
