# Licensing & Data Attribution (`sabatku-church-data`)

## Pipeline Code & Scripts
Scripts, schemas, and build tools in this repository (`scripts/`, `schema/`, `tests/`, `.github/`) are licensed for SabatKu project use.

## Third-Party Public Datasets & Required Attributions
Generated directory packages combine multiple public datasets, each retaining its original license and attribution requirements:

1. **GC ASTR / OrgMast, Adventist Organizational Directory & Adventist Yearbook**
   - Source: General Conference of Seventh-day Adventists, Office of Archives, Statistics, and Research (ASTR).
   - Used for official organizational hierarchy (`StructureId`, `OrgMastCode`, `PeriodId`), local congregation directory identifiers, and Yearbook institutional references.

2. **Kemendikdasmen Dapodik (Sekolah Indonesia)**
   - Source: Kementerian Pendidikan Dasar dan Menengah Republik Indonesia.
   - Used for Indonesian Adventist school registry metadata (`NPSN`, level, address, public coordinates).

3. **OpenStreetMap**
   - Attribution: `© OpenStreetMap contributors`
   - License: Open Database License (ODbL 1.0) — https://www.openstreetmap.org/copyright

4. **OpenFreeMap / OpenMapTiles**
   - Rendered at runtime by MapLibre Android SDK in SabatKu (`© OpenFreeMap · OpenMapTiles · OpenStreetMap`).
