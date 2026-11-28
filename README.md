# AgroRain — Sistem Monitoring Hujan & Permukaan Air Berbasis IoT

**AgroRain** adalah aplikasi web **Progressive Web App (PWA)** untuk memantau kondisi hujan dan ketinggian/jarak permukaan air secara real-time menggunakan **ESP32**, sensor **Raindrop FC-37**, dan sensor ultrasonik **HC-SR04** yang terhubung ke **Blynk Cloud** melalui **Netlify Functions**.

---

## Fitur Utama

- **Monitoring Real-Time (Auto-Refresh 5 Detik)**: Memperbarui data otomatis setiap 5 detik selama tab/halaman aktif (`document.visibilityState === "visible"`).
- **Integrasi Aman via Netlify Functions**: `BLYNK_AUTH_TOKEN` dan `BLYNK_SERVER` disimpan di environment variables Netlify—tidak ada token di kode frontend dan tidak perlu input manual di website.
- **4 Kondisi Hujan**: Menampilkan nilai sensor hujan (`V0`) dan status kondisi (`V1`: *Tidak Hujan*, *Gerimis*, *Hujan Sedang*, *Hujan Lebat*).
- **Deteksi Validitas Sensor Jarak (`V2` & `V3`)**: Jika sensor HC-SR04 tidak terdeteksi, nilai lama tidak ditampilkan sebagai pengukuran terbaru dan grafik tidak memplot titik palsu.
- **Deteksi Status Koneksi ESP32**: Memeriksa status perangkat di Blynk (`isHardwareConnected`). Jika perangkat offline, sistem menampilkan peringatan bahwa data tidak diperbarui.
- **Grafik Sesi Aktif**: Grafik interaktif pengamatan `V0` dan `V2` selama halaman aktif tanpa data simulasi.
- **Piramida DIKW**: Visualisasi dan penjelasan *Data, Information, Knowledge, Wisdom* dalam konteks sistem AgroRain.
- **PWA Siap Install**: Mendukung instalasi ke layar utama HP/laptop (`manifest.json`, ikon PNG/SVG, dan `service-worker.js` yang tidak meng-cache respons API sensor).

---

## Struktur Direktori

```text
agrorain/
├── .env.example
├── .gitignore
├── README.md
├── netlify.toml
├── netlify/
│   └── functions/
│       └── blynk.mjs
└── public/
    ├── index.html
    ├── style.css
    ├── script.js
    ├── manifest.json
    ├── service-worker.js
    └── icons/
        ├── icon.svg
        ├── icon-192.png
        ├── icon-512.png
        └── icon-maskable-512.png
```

---

## Mapping Datastream Blynk

| Virtual Pin | Tipe Data | Keterangan |
| :--- | :--- | :--- |
| `V0` | Integer | Nilai sensor hujan (FC-37) |
| `V1` | String | Kondisi hujan (`Tidak Hujan`, `Gerimis`, `Hujan Sedang`, `Hujan Lebat`) |
| `V2` | Double | Jarak permukaan air dalam cm (HC-SR04) |
| `V3` | String | Status pembacaan sensor jarak (mis. `Terdeteksi`, `Tidak Terdeteksi`) |

---

## Cara Deploy ke GitHub & Netlify

1. **Unggah ke GitHub**:
   - Inisialisasi repositori Git di folder proyek (`git init`, `git add .`, `git commit -m "Initial commit AgroRain PWA"`).
   - Push ke repositori GitHub Anda.
2. **Hubungkan ke Netlify**:
   - Masuk ke [Netlify](https://app.netlify.com/) → **Add new site** → **Import an existing project**.
   - Pilih repositori GitHub Anda. Netlify akan otomatis membaca konfigurasi dari `netlify.toml` (`publish = "public"`, `functions = "netlify/functions"`).
3. **Atur Environment Variables di Netlify**:
   - Buka **Site configuration** → **Environment variables** → **Add a variable**:
     - `BLYNK_AUTH_TOKEN` = Auth Token perangkat ESP32 Anda dari Blynk Console.
     - `BLYNK_SERVER` = Server regional Blynk Anda (contoh: `blynk.cloud`, `sgp1.blynk.cloud`, `ny3.blynk.cloud`, atau `fra1.blynk.cloud`).
4. **Deploy / Redeploy**:
   - Trigger deploy agar Netlify Functions membaca environment variables terbaru.

### Pengujian Lokal (Opsional)

Jika menggunakan Netlify CLI:
```bash
cp .env.example .env
# Isi BLYNK_AUTH_TOKEN dan BLYNK_SERVER di .env
netlify dev
```
