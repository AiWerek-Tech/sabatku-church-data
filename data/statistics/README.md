# Paket Statistik Advent

## Operasi lokal

Pakai Node 24.14.1 dari akar sabatku-church-data. Proses lokal tidak memerlukan kredensial, server aplikasi, Firebase, atau akses akun pengguna.

```powershell
npm run stats:all
npm run stats:stage
```

- `stats:all` membuat katalog dokumen, normalisasi, daftar perbedaan, SQLite, gzip dan manifest, lalu melakukan validasi dan uji regresi. Input sama, versi sama dan toolchain yang sama harus menghasilkan SHA-256 yang identik. CI menguji hasil dua build. Gunakan versi baru dalam `$env:STATS_VERSION` dengan format YYYY.MM.DD.N setiap ada perubahan yang akan diedarkan.
- `dist/statistics/coverage.json` berisi jumlah nilai per organisasi dan tanggal. `review.json` berisi bukti yang harus diperiksa. Keduanya hasil build. Berkas publik yang diperlukan aplikasi hanya manifest dan gzip.
- `stats:stage` membuat pratinjau di `dist/preview/statistics-<versi>`. Jalur ini tidak menulis ke `public`. Skrip tidak menerbitkan apa pun. Verifikasi izin menggunakan dan mendistribusikan data untuk setiap sumber sebelum rilis.
- Untuk pemutakhiran seed Android, salin hanya `manifest.json` dan `statistics.db.gz` yang sudah divalidasi ke `app/src/main/assets/statistics`. Periksa lagi SHA di APK yang dihasilkan. Jangan mengganti paket direktori.
- Bila rilis telah diotorisasi, gunakan tag mandiri `statistics-<versi>` pada repositori data dengan gzip dan SHA256SUMS. Jalankan `npm run stats:stage -- --check-release` untuk mengunduh dan memeriksa aset GitHub. Gabungkan hanya `public/statistics/manifest.json` pratinjau ke situs Pages lengkap setelah verifikasi. Pertahankan manifest direktori yang sudah terbit beserta seluruh berkas publik lainnya. Jangan memakai manifest direktori lokal yang lebih tua. Publikasi berikutnya juga harus mempertahankan subdirektori statistik.
- Untuk memulihkan paket publik, buat versi lebih tinggi dari input baik terakhir dan ulangi verifikasi. Aplikasi menolak penurunan versi dari jaringan. Pemulihan manual di perangkat dapat memilih cadangan lokal.

## Sumber dan bukti

`annual.json` memuat transkripsi tabel *Churches, Companies, and Church Membership* dari [arsip laporan resmi](https://documents.adventistarchives.org/Statistics/ASR/). Tahun adalah periode statistik, bukan tahun terbit. Kode dokumen, nomor halaman, ID struktur dan posisi kolom mengikat angka ke sumber. Halaman mengacu pada penanda PDF di hasil indeks. Verifikasi tampilan cetak dan edisi revisi masih diperlukan. `detail`, `summary` dan `prior` membedakan baris detail, ringkasan dan pembanding tahun sebelumnya. Sufiks A berarti edisi awal. Edisi tanpa A diberi status laporan, tanpa asumsi bahwa revisi selanjutnya tidak ada.

[Papua Mission](https://www.adventistyearbook.org/entity?EntityID=13410) menggunakan StructureID 13410. Identitas eksternal dibedakan per namespace. OrgMastID diambil dari pengayaan direktori. AdmFieldID bukan pengganti ID struktur. Nama dan induk di org_history mencerminkan revisi master yang tercantum pada paket. Jangan menganggap induk saat ini juga berlaku untuk semua tahun. org_events mencatat perubahan yang ditangani secara khusus. Pemetaan yang belum cukup jelas tidak boleh diotomatisasi berdasarkan kemiripan nama.

Untuk sumber direktori gunakan `data/countries/{ID,MY,TL}/organization-enrichment.json`. Tanggal pengambilan bukan periode angka. Ambil tanggal dalam teks dan pertahankan snapshot Juni secara terpisah. Definisi saat ini menerima 30 Juni dan akhir Desember. Periode lain perlu penyesuaian parser dan kontrak klien. Snapshot 2025 yang terhubung ke WEIN baru ditahan.

`extract_sha256` merupakan hash transkripsi, bukan hash PDF. Kolom `original_sha256` dibiarkan kosong bila dokumen asli belum berhasil diperoleh. Jangan menganggap status pemeriksaan hak sebagai izin. Akses 403 tidak boleh diakali.

## Pembaruan sumber

```powershell
npm run stats:discover
npm run stats:fetch -- ASR2026A
npm run stats:extract -- <lokasi-PDF-resmi> <lokasi-tabel-JSON>
```

Untuk PDF dengan lapisan teks, tersedia opsi ekstraksi berbasis tata letak. Pasang dependensi di scripts/statistics/requirements.txt pada komputer pengolah. Jalankan `python scripts/statistics/pdf_table.py laporan.pdf tata-letak.json sources/raw/statistics/hasil-baru`. Setiap edisi memerlukan pemeriksaan visual terlebih dahulu. Konfigurasi berisi sha256 PDF, doc dan array pages. Setiap halaman memerlukan nomor PDF page (mulai dari 1), potongan teks header yang cocok, 17 batas horizontal bounds untuk 16 kolom angka dalam satuan poin, dan array rows. Setiap baris membutuhkan label persis di sebelah kiri kolom angka, sepasang koordinat vertical dari bagian atas halaman, year, id struktur dan variant. Alat menolak sel kosong, angka ambigu atau teks yang melintasi batas. Cocokkan evidence.json dengan gambar asli sebelum memakai table.json dalam stats:extract. Jangan menerbitkan salinan dokumen atau potongan tata letak sumber yang dibatasi.

Pengambilan dokumen dilakukan di luar Android. Hasil disimpan menurut hash pada `sources/raw/statistics` yang diabaikan Git. Klien memakai ETag dan Last-Modified bila cache valid, membatasi ukuran dan waktu, menunda antarpermintaan, mengulang gangguan jaringan atau 5xx hingga tiga percobaan, serta mencatat status di `dist/statistics/acquisition.json`. Dokumen baru tetap perlu diperiksa dan ditranskripsi. Proses extract memvalidasi tabel yang ditranskripsi manual dengan bentuk array JSON seperti annual.json dan mencatat SHA-256 PDF. Proses itu tidak melakukan OCR dan tidak menjamin transkripsi sesuai isi PDF.

Tinjau setiap baris `proposed.json` terhadap PDF, termasuk judul kolom, organisasi, halaman dan periode. Setelah konfirmasi tambahkan alasan pada reason dan tambahkan baris ke array `data/statistics/revisions.json` secara berurutan. Pertahankan annual.json sebagai riwayat. Hash supersedes harus cocok dengan baris lama. Jangan menerima usulan yang hanya didasarkan pada selisih hitung. Tinjau perubahan di review dan coverage sebelum peredaran.

## Kamus dan perhitungan

Urutan 16 nilai wajib pada setiap baris tahunan mengikuti tabel berikut.

| Posisi | Kode | Makna |
|---|---|---|
| 1–3 | churches, companies, attendance | Gereja, cabang dan rata-rata kehadiran ibadah |
| 4 | opening | Anggota pada awal periode |
| 5–7 | baptisms, former_baptisms, professions | Baptisan, baptisan kembali mantan anggota dan pengakuan iman |
| 8–9 | transfers_in, adjustments_in | Pindah masuk dan penyesuaian positif |
| 10–14 | transfers_out, deaths, dropped, missing, adjustments_out | Pindah keluar, meninggal, dikeluarkan, hilang dan penyesuaian negatif |
| 15–16 | members, ss_attendance | Anggota akhir dan rata-rata kehadiran Sekolah Sabat |

Nilai kosong atau elipsis ditulis null. Nol hanya dipakai jika tercetak sebagai nol. Kolom kosong tidak dimasukkan ke observations. Pemeriksaan saldo menjumlahkan nilai yang tersedia dari kolom 4–9 dan mengurangi kolom 10–14. Kesesuaian dengan kolom 15 adalah pemeriksaan aritmetika, bukan bukti kelengkapan. Baris dengan selisih ditahan. Bila dua versi berbeda pada satu sel dan setidaknya satu baris seimbang, hanya nilai bersama yang dipakai. Lihat [detail EIUC](https://documents.adventistarchives.org/Statistics/ASR/ASR2026A.pdf?ID=890#page=17) dan [ringkasannya](https://documents.adventistarchives.org/Statistics/ASR/ASR2026A.pdf?ID=890#page=18).

Indikator bertanda bintang dihitung SabatKu. Perubahan adalah anggota akhir dikurangi anggota awal. Pertumbuhan memakai perubahan dibagi anggota awal. Rasio baptisan memakai jumlah baptisan tanpa menambahkan mantan anggota, dibagi anggota awal. Rasio kehadiran memakai jumlah rata-rata peserta dibagi anggota akhir, bisa melebihi 100%. Rasio SS terhadap ibadah memakai dua angka kehadiran. Kepadatan per gereja menggunakan jumlah gereja. Rasio penduduk terbitan dan hasil pembagian setempat dipisahkan. Pembagi nol dan input kosong menghasilkan tanda pisah. Dua uni Indonesia hanya dijumlahkan pada akhir 2025 untuk indikator aditif yang tersedia di keduanya. Tidak ada penjumlahan induk beserta anaknya.
