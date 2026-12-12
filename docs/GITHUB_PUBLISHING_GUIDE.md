# Panduan Publikasi `sabatku-church-data` ke GitHub (Pages + Releases)

Dokumen ini menjelaskan langkah tepat untuk mempublikasikan repositori `sabatku-church-data` ke organisasi/akun **`AiWerek-Tech`** agar aplikasi SabatKu Android dapat mengunduh `manifest.json` (GitHub Pages) dan `country-ID.db.gz` (GitHub Releases) secara otomatis dengan biaya **Rp0**.

---

## Prasyarat
- Akun GitHub dengan akses ke **`AiWerek-Tech`** (sudah login di GitHub CLI `gh`).
- Commit awal sudah dibuat di branch `main` lokal (`d:\my_dev\SabatKu\sabatku-church-data`).
- Verifikasi login GitHub CLI di PowerShell:
  ```powershell
  gh auth status
  ```
  *(Jika belum login, jalankan `gh auth login` dan pilih `GitHub.com` → `HTTPS` → login lewat browser.)*

---

## Langkah 1 — Buat Repo Publik di GitHub & Push Branch `main`

Jalankan perintah berikut di PowerShell dari folder `d:\my_dev\SabatKu\sabatku-church-data`:

```powershell
cd d:\my_dev\SabatKu\sabatku-church-data

# Buat repositori publik baru & otomatis hubungkan remote 'origin' lalu push branch main
gh repo create AiWerek-Tech/sabatku-church-data --public --source=. --remote=origin --push `
  --description "SabatKu Connect offline-first Adventist Church, School & Organization Directory (SQLite FTS5 + GitHub Pages & Releases)"
```

> **Alternatif tanpa `gh` (manual via web GitHub):**
> 1. Buka `https://github.com/new` → Owner: `AiWerek-Tech`, Repository name: `sabatku-church-data`, Visibility: **Public**, jangan centang README/gitignore.
> 2. Jalankan:
>    ```powershell
>    cd d:\my_dev\SabatKu\sabatku-church-data
>    git remote add origin https://github.com/AiWerek-Tech/sabatku-church-data.git
>    git push -u origin main
>    ```

---

## Langkah 2 — Aktifkan GitHub Pages (Source: GitHub Actions)

1. Buka halaman **Settings → Pages** di repositori `https://github.com/AiWerek-Tech/sabatku-church-data/settings/pages`.
2. Pada bagian **Build and deployment → Source**, pilih **`GitHub Actions`** *(bukan Deploy from a branch)*.
3. Simpan perubahan.

*(Atau via GitHub CLI API:)*
```powershell
gh api -X POST repos/AiWerek-Tech/sabatku-church-data/pages -f build_type=workflow
```

---

## Langkah 3 — Rilis Otomatis Pertama (GitHub Releases + GitHub Pages)

Workflow [`.github/workflows/publish-directory.yml`](../.github/workflows/publish-directory.yml) sudah dirancang untuk melakukan semuanya secara **otomatis dan deterministik** begitu sebuah tag `directory-YYYY.MM.DD` di-push:
1. Membangun `dist/country-ID.db.gz`, `dist/core-org-global.db.gz`, `dist/SHA256SUMS.txt`, dan `public/manifest.json` dengan versi & tag yang **100% sinkron**.
2. Menjalankan gerbang kualitas `npm run validate` dan `npm test` (`8/8 PASS`).
3. Mempublikasikan GitHub Release dengan 3 berkas artefak di atas.
4. Men-deploy `public/manifest.json` + `public/index.html` ke GitHub Pages.

Jalankan perintah tag berikut di PowerShell:

```powershell
cd d:\my_dev\SabatKu\sabatku-church-data
git tag -a directory-2026.12.13 -m "Release SabatKu Directory Indonesia v2026.12.13 (3/3 Uni Lengkap: 2.889 entitas)"
git push origin directory-2026.12.13
```

Pantau proses workflow sampai hijau (biasanya ~45–60 detik):
```powershell
gh run watch
```

---

## Langkah 4 — Verifikasi Endpoint Publik (Siap Dipakai Android!)

Setelah workflow `Publish SabatKu Directory (Releases + Pages)` berstatus **Success**, pastikan kedua URL publik berikut merespons **HTTP 200** dan checksum cocok:

```powershell
# 1. Cek manifest.json di GitHub Pages
Invoke-RestMethod "https://aiwerek-tech.github.io/sabatku-church-data/manifest.json" | ConvertTo-Json -Depth 6

# 2. Cek ketersediaan paket SQLite terkompresi di GitHub Releases (HTTP 200 / 302)
Invoke-WebRequest -Method Head "https://github.com/AiWerek-Tech/sabatku-church-data/releases/download/directory-2026.12.13/country-ID.db.gz" | Select-Object StatusCode
```

---

## Cara Merilis Pembaruan Data Berikutnya (Nanti)
Setiap kali ada koreksi jemaat baru, pembaruan Dapodik, atau ekspansi negara lain:
1. Perbarui data di `data/` lalu uji lokal (`npm run build:id && npm run validate && npm test`).
2. Commit & push ke `main`.
3. Buat dan push tag baru `git tag -a directory-YYYY.MM.DD -m "..." && git push origin directory-YYYY.MM.DD` (atau klik **Run workflow** secara manual di tab **Actions → Publish SabatKu Directory**).
4. **Rollback darurat:** Jika rilis terbaru bermasalah, jalankan ulang `Publish SabatKu Directory` dengan `dataset_version` versi sebelumnya, atau pulihkan dari rilis GitHub sebelumnya (semua versi lama tetap tersimpan abadi di GitHub Releases).
