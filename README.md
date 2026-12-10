# PawSense

Dashboard IoT untuk Smart Cat Feeder & Waterer Kelompok 10. Dashboard memantau berat pakan dan volume air dari dual load cell lewat panel OLED Pakan dan OLED Air, serta level tangki, pompa, ulir anti-macet, dan interlock tutup pakan. Pengguna dapat mengirim perintah pakan dan pompa, mengatur jadwal harian WIB, serta melihat snapshot ESP32-CAM dan grafik konsumsi 7 atau 14 hari.

## Jalankan di komputer pengembangan

Gunakan Node.js 24.

```sh
npm ci
npm run dev
```

Buka `http://localhost:3000`. Tanpa konfigurasi tambahan, mode demo memakai data contoh dan foto ilustrasi. Perubahan jadwal, percobaan pakan, dan status pompa demo tersimpan di browser ini. Jadwal demo dapat diedit dan menampilkan waktu berikutnya. Eksekusi jadwal terjadi di firmware saat perangkat telah terhubung.

```sh
npm run typecheck
npm run build
npm start
```

## Webcam dan pemantauan nafsu makan

Di **Kamera AI**, pilih **Webcam → Aktifkan webcam** dan arahkan kamera laptop ke area mangkuk. Browser membutuhkan izin kamera serta halaman HTTPS atau localhost. Model COCO-SSD diunduh saat pertama digunakan. Deteksi berjalan di browser dan video tetap di perangkat itu. Tab perlu terbuka untuk memantau kucing.

Di **Pantau nafsu makan**, masukkan berat porsi yang ditimbang dan mulai sesi. Jika model melihat kucing saat sesi berjalan, deteksi ikut dicatat. Saat sesi selesai, timbang dan masukkan sisa pakan. Riwayat menampilkan pakan yang dimakan dan persentase dari porsi. Di bawah 50% ditandai sebagai asupan rendah, 50% hingga kurang dari 70% perlu dipantau, dan mulai 70% ditandai sebagai asupan baik. Indikator ini membantu melihat perubahan pola makan yang bisa didiskusikan dengan dokter hewan.

Mode demo menyimpan catatan di browser. Mode live menyimpan histori per feeder di database dan memerlukan `npm run db:migrate` untuk membuat tabel sesi makan pada database yang sudah ada.

## Neon dan Vercel

PawSense memakai PostgreSQL dan `DATABASE_URL` untuk penyimpanan mode live, mengikuti pola deployment Robotic-inventory-club. Buat database terpisah untuk PawSense. Jika ingin database dengan tautan klaim, CLI Neon menyediakan alur berikut. Tautan klaim dan masa berlakunya diberikan oleh Neon setelah proyek dibuat.

```sh
npx neon@latest claim create --project-name pawsense --file=.env.local
npm run db:migrate
```

Untuk database Neon yang sudah ada, masukkan connection string ber-TLS dari panel **Connect** ke `DATABASE_URL` di `.env.local`, lalu jalankan migrasi yang sama. Simpan variabel konfigurasi di `.env.local` saat pengembangan dan di **Environment Variables** Vercel untuk deployment.

| Nama | Kegunaan |
| --- | --- |
| `IOT_MODE` | `demo` untuk halaman publik simulasi, atau `live` untuk perangkat nyata |
| `DATABASE_URL` | Connection string Neon untuk database PawSense |
| `DEVICE_ID` | ID satu feeder yang dilayani deployment ini, misalnya `feeder-01` |
| `DASHBOARD_ACCESS_KEY` | Kunci operator acak, minimal 24 karakter |
| `DEVICE_TOKEN` | Kunci perangkat acak yang berbeda, minimal 24 karakter |

Buat masing-masing kunci dengan `openssl rand -hex 32`. Dashboard live mengharuskan login untuk menampilkan data, snapshot, dan kontrol. Simpan kredensial di pengaturan server dan gunakan database terpisah untuk Preview dan Production.

Impor checkout ke Vercel dengan preset **Next.js** dan Node.js 24, atau gunakan CLI. Untuk deployment demo sementara dengan tautan klaim, jalankan CLI dari direktori proyek yang belum terhubung ke Vercel.

```sh
npx vercel@latest deploy --temporary -y
```

CLI menampilkan URL aplikasi, URL klaim, dan masa berlaku. Setelah mengklaim proyek, masukkan variabel mode live di Vercel, jalankan migrasi untuk database tujuan, dan buat deployment baru. Jika VPS atau perangkat memakai MQTT, jalankan bridge di host yang selalu aktif.

Untuk rilis otomatis, hubungkan repositori di **Settings → Git** dan pilih `main` sebagai **Production Branch**. Setiap push ke `main` memicu deployment Production dengan variabel yang sudah disimpan di Vercel.

## Kontrak integrasi ESP32

Sinkronkan jam perangkat melalui NTP. Kirim waktu pengukuran dalam ISO 8601; jadwal harian memakai `Asia/Jakarta`. Permintaan HTTPS perangkat memakai header `Authorization: Bearer $DEVICE_TOKEN` dan `Content-Type: application/json` jika membawa JSON. API menolak pengiriman perangkat selama mode demo aktif.

| Endpoint | Operasi |
| --- | --- |
| `POST /api/device/telemetry` | Kirim telemetri terbaru. Pengukuran yang lebih lama diabaikan. |
| `POST /api/device/events` | Catat konsumsi, deteksi kamera, jadwal yang dieksekusi, atau kemacetan. ID event yang sama tidak digandakan. |
| `GET /api/device/schedules` | Ambil `{ timeZone, schedules }` dengan ID, nama, jam `HH:mm`, porsi `grams`, dan `enabled`. Simpan jadwal di firmware. |
| `POST /api/device/commands` | Ambil maksimal satu perintah `{ id, kind, expiresAt, grams atau enabled }`. Jawaban memakai wadah `{ commands: [...] }`. |
| `POST /api/device/ack` | Konfirmasi `{ id, status: "completed" atau "failed", dispensedG? }`. Untuk pengeluaran pakan yang selesai, kirim berat aktual `dispensedG`. |

Contoh payload telemetri.

```json
{
  "observedAt": "2026-11-23T09:12:04.000Z",
  "foodG": 74,
  "waterMl": 245,
  "waterLevel": 68,
  "pumpOn": true,
  "uvFood": "off",
  "uvWater": "active",
  "lidClosed": true,
  "auger": "idle",
  "rssi": -54
}
```

`waterLevel` memakai persen. `waterMl` adalah volume pada wadah. Nilai `uvFood` dan `uvWater` bisa `active`, `off`, atau `fault`; nilai `auger` bisa `idle`, `feeding`, `reversing`, atau `jammed`. `rssi` bersifat opsional. Status offline ditampilkan setelah 30 detik tanpa pengukuran baru.

Contoh event konsumsi terukur.

```json
{
  "id": "3d33d8b0-741c-4c9c-9f60-ec16877971b9",
  "kind": "consumption",
  "observedAt": "2026-11-23T09:12:09.000Z",
  "foodG": 18.4,
  "waterMl": 12
}
```

- `cat_detected` dan `feeding_verified` menerima `confidence` (0–1) dan `snapshotJpeg` (JPEG base64 tanpa prefiks data URL, maksimal 192 KiB setelah dekode). `feeding_verified` juga bisa mencatat jumlah konsumsi terukur.
- Untuk `scheduled_feed`, kirim `dispensedG`. Gunakan `jam` untuk mencatat kemacetan. Grafik menghitung konsumsi dari `consumption` dan `feeding_verified` saja. Kirim setiap delta konsumsi hanya sekali meski kamera dan sensor sama-sama melaporkannya.
- `kind: "feed"` memakai target penambahan `grams` antara 10 dan 100. `kind: "pump"` memakai status tujuan `enabled`. Di mode live, perintah mengikuti konfirmasi perangkat di riwayat. Perintah memiliki masa berlaku dua menit dan dapat dikirim ulang sesudah 15 detik jika belum dikonfirmasi.
- Firmware perlu menyimpan ID perintah yang sudah mulai diproses secara persisten, menolak perintah kedaluwarsa, dan mengirim ulang konfirmasi untuk duplikat. Jadwal juga perlu dijalankan sekali per ID per tanggal setempat. Kalibrasi takaran, proteksi motor, batas isi mangkuk, serta interlock UV-C tetap dijalankan di perangkat. Dashboard menampilkan status interlock tutup pakan. API telemetri tetap menerima kolom UV-C yang dikirim firmware.

### Opsi broker MQTT

Jalankan `npm run mqtt:bridge` dengan `DASHBOARD_URL`, `DEVICE_ID`, `DEVICE_TOKEN`, `MQTT_URL` (`mqtts://` atau `wss://`), dan bila diperlukan `MQTT_USERNAME` serta `MQTT_PASSWORD`. Gunakan ACL broker agar feeder hanya dapat menerbitkan ke tiga topik masuk dan membaca dua topik keluar di bawah ID-nya. Konfigurasi contoh tersedia di `.env.example`.

| Topik dalam `pawsense/{DEVICE_ID}/` | Arah | Payload |
| --- | --- | --- |
| `telemetry` | ESP32 → bridge | JSON telemetri |
| `events` | ESP32 → bridge | JSON event dan snapshot |
| `ack` | ESP32 → bridge | JSON konfirmasi perintah |
| `commands` | Bridge → ESP32 | Satu perintah JSON per pesan, tanpa retain |
| `schedules` | Bridge → ESP32 | `{ timeZone, schedules }`, retained, ganti daftar lokal |

Gunakan QoS 1. ESP32 yang memakai API HTTPS langsung mengambil jadwal dan perintah sendiri. Untuk koneksi MQTT, bridge menyinkronkan jadwal dan perintah melalui API, sementara browser memperbarui tampilan kira-kira setiap 3,5 detik. Target latensi perangkat pada proposal perlu diukur pada integrasi hardware.
