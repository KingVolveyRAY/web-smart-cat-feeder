# PawSense

[![PawSense Smart Cat Feeder & Waterer](public/images/hero.webp)](https://web-smart-cat-feeder.vercel.app/)

**Smart Cat Feeder & Waterer · Kelompok 10**

PawSense adalah dashboard IoT untuk memantau pakan dan air minum kucing dari jarak jauh. Pemilik bisa melihat data sensor, memberi pakan, mengatur jadwal harian WIB, dan mencatat pola makan. ESP32 menangani sensor dan aktuator di perangkat.

[Buka dashboard PawSense](https://web-smart-cat-feeder.vercel.app/) · [Mulai lokal](#jalankan-di-komputer-pengembangan) · [Konfigurasi live](#neon-dan-vercel) · [Integrasi ESP32](#kontrak-api-esp32)

## Fitur dashboard

| Fitur | Yang bisa dilakukan |
| --- | --- |
| **Ringkasan perangkat** | Lihat berat pakan, pembacaan air, level tangki, status pompa, ulir pakan, dan interlock tutup. |
| **Pakan dan pompa** | Isi air secara manual atau dengan pelampung, atur jadwal pakan harian, dan lihat konfirmasi ESP32 di riwayat. |
| **Kamera AI** | Gunakan webcam USB atau kamera laptop untuk mendeteksi kucing di area mangkuk. |
| **Nafsu makan** | Bandingkan porsi dengan sisa pakan per sesi dan pantau asupan rendah yang berulang. |
| **Tren konsumsi** | Lihat grafik konsumsi pakan dan air sepanjang 7 atau 14 hari. |

Di banner dashboard, tekan **Sapa kucing** untuk memainkan animasi singkat. Pengaturan kurangi gerakan menampilkan pose statis.

## Arsitektur

```mermaid
flowchart LR
    subgraph Browser["Browser pemilik"]
        Webcam["Webcam laptop"] --> Model["Deteksi kucing COCO-SSD"]
        Model --> Dashboard["Dashboard PawSense"]
    end
    Dashboard <-->|Data dan kontrol| API["API Next.js di Vercel"]
    ESP32["ESP32 dan sensor"] <-->|HTTPS| API
    ESP32 <-->|MQTT opsional| Bridge["Bridge MQTT"]
    Bridge <-->|HTTPS| API
    API <-->|SQL| Neon["PostgreSQL di Neon"]
```

Browser mengolah video webcam dan mengirim catatan sesi makan ke API setelah pemilik menyimpannya. ESP32 mengirim telemetri serta mengambil jadwal dan perintah. API menyimpan data dan konfirmasi perangkat di PostgreSQL.

## Tech stack

| Bagian | Teknologi |
| --- | --- |
| **Dashboard** | ![Next.js](https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=nextdotjs&logoColor=white) ![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white) |
| **Runtime dan validasi** | ![Node.js 24](https://img.shields.io/badge/Node.js-24-417E38?style=flat-square&logo=nodedotjs&logoColor=white) ![Zod](https://img.shields.io/badge/Zod-3E67B1?style=flat-square&logo=zod&logoColor=white) |
| **Grafik dan animasi** | ![Chart.js](https://img.shields.io/badge/Chart.js-E4507C?style=flat-square&logo=chartdotjs&logoColor=white) ![GSAP](https://img.shields.io/badge/GSAP-1E3320?style=flat-square&logo=gsap&logoColor=88CE02) · Motion |
| **Deteksi kucing** | ![TensorFlow.js](https://img.shields.io/badge/TensorFlow.js-D66700?style=flat-square&logo=tensorflow&logoColor=white) · COCO-SSD |
| **Database dan hosting** | ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white) ![Neon](https://img.shields.io/badge/Neon-064E3B?style=flat-square&logo=neon&logoColor=white) ![Vercel](https://img.shields.io/badge/Vercel-000000?style=flat-square&logo=vercel&logoColor=white) |
| **Perangkat** | ![ESP32](https://img.shields.io/badge/ESP32-C91E23?style=flat-square&logo=espressif&logoColor=white) ![MQTT](https://img.shields.io/badge/MQTT-660066?style=flat-square&logo=mqtt&logoColor=white) · API HTTPS |

## Jalankan di komputer pengembangan

Gunakan **Node.js 24**. Instal dependensi dari lockfile dan jalankan server pengembangan.

```sh
npm ci
npm run dev
```

Buka [http://localhost:3000](http://localhost:3000). Dengan konfigurasi bawaan, mode demo memakai data contoh dan foto ilustrasi. Perubahan jadwal, simulasi pemberian pakan, status pompa, dan catatan makan demo tersimpan di browser. Jadwal demo dapat diedit dan menampilkan waktu berikutnya. Firmware menangani eksekusi jadwal pada perangkat yang terhubung.

Untuk memeriksa dan menjalankan build produksi secara lokal, gunakan perintah berikut.

```sh
npm run typecheck
npm run build
npm start
```

## Webcam dan pemantauan nafsu makan

1. Di **Kamera AI**, pilih **Webcam → Aktifkan webcam** dan arahkan kamera ke area mangkuk. Halaman membutuhkan HTTPS atau localhost serta izin kamera di browser.
2. Di **Pantau nafsu makan**, timbang pakan yang diberikan, masukkan beratnya, lalu pilih **Mulai sesi**.
3. Saat sesi selesai, timbang dan masukkan sisa pakan. Simpan hasil untuk melihat jumlah yang dimakan, persentase dari porsi, dan indikator asupan.

COCO-SSD diunduh saat webcam digunakan. Deteksi berjalan di browser, video tetap di perangkat, dan tab perlu terbuka saat pemantauan. Jika model mendeteksi kucing selama sesi, hasil deteksinya ikut tercatat. Pengisian berat manual bisa dipakai ketika load cell belum terpasang.

| Contoh porsi | Sisa | Dimakan | Indikator |
| ---: | ---: | ---: | --- |
| 50 g | 30 g | 20 g (40%) | Asupan rendah |
| 50 g | 15 g | 35 g (70%) | Asupan baik |
| 50 g | 10 g | 40 g (80%) | Asupan baik |

Asupan di bawah 50% ditandai rendah, 50% hingga kurang dari 70% perlu dipantau, dan mulai 70% ditandai baik. Dashboard menyoroti asupan rendah dalam dua sesi berturut-turut. Gunakan indikator untuk memantau pola makan dan diskusikan perubahan yang berulang dengan dokter hewan.

Mode demo memakai penyimpanan browser. Mode live menyimpan riwayat per feeder di database. Jalankan `npm run db:migrate` pada database yang sudah ada untuk menyiapkan tabel sesi makan.

## Struktur repositori

| Lokasi | Isi |
| --- | --- |
| [`app/`](app/) | Halaman, gaya visual, serta API dashboard dan ESP32 |
| [`components/`](components/) | UI dashboard, webcam, grafik, dan sesi makan |
| [`lib/`](lib/) | Tipe data, validasi payload, aturan asupan, dan akses database |
| [`db/schema.sql`](db/schema.sql) | Tabel telemetri, jadwal, event, perintah, dan sesi makan |
| [`scripts/`](scripts/) | Migrasi database dan bridge MQTT |
| [`firmware/PawSenseUji/`](firmware/PawSenseUji/) | Sketch ESP32 DevKit untuk dua HX711 (pakan dan air), ultrasonik, dua OLED, dan stepper dengan jadwal WIB |

## Neon dan Vercel

### Konfigurasi mode live

Buat database Neon untuk PawSense. Untuk database yang sudah tersedia, salin connection string ber-TLS dari **Connect** ke `DATABASE_URL`. Simpan konfigurasi lokal di `.env.local` dengan [.env.example](.env.example) sebagai acuan.

| Variabel | Kegunaan |
| --- | --- |
| `IOT_MODE` | `demo` untuk simulasi atau `live` untuk perangkat nyata |
| `DATABASE_URL` | Connection string PostgreSQL ber-TLS dari Neon |
| `DEVICE_ID` | ID feeder, misalnya `feeder-01` |
| `DASHBOARD_ACCESS_KEY` | Kunci operator acak dengan minimal 24 karakter |
| `DEVICE_TOKEN` | Kunci ESP32 acak dengan minimal 24 karakter dan berbeda dari kunci operator |

Buat masing-masing kunci dengan `openssl rand -hex 32`. Dashboard live meminta login untuk menampilkan data, snapshot, dan kontrol perangkat. Pada ESP32, gunakan `DEVICE_TOKEN` untuk autentikasi API.

Jalankan migrasi untuk database yang dipakai aplikasi.

```sh
npm run db:migrate
```

Jika ingin membuat database Neon dengan tautan klaim, gunakan CLI berikut. Neon menampilkan tautan klaim dan masa berlakunya.

```sh
npx neon@latest claim create --project-name pawsense --file=.env.local
npm run db:migrate
```

### Deployment otomatis

1. Hubungkan repositori GitHub ke Vercel dengan preset **Next.js** dan Node.js 24.
2. Di **Settings → Git**, pilih `main` sebagai **Production Branch**.
3. Atur variabel mode live di **Environment Variables**, lalu migrasikan database target. Vercel Production membuka dashboard Live. Gunakan database terpisah untuk Preview dan Production.

Setelah pemeriksaan lulus, push perubahan ke `main` untuk memicu deployment Production. Jika [skema database](db/schema.sql) berubah, jalankan migrasi pada database tujuan sebelum merilis kode yang membutuhkan tabel baru.

<details>
<summary>Deployment demo sementara dengan CLI Vercel</summary>

Dari direktori proyek yang belum terhubung ke Vercel, jalankan perintah berikut.

```sh
npx vercel@latest deploy --temporary -y
```

CLI menampilkan URL aplikasi, URL klaim, dan masa berlaku. Setelah proyek diklaim, isi variabel mode live dan jalankan migrasi sebelum deployment baru.

</details>

## Kontrak API ESP32

Sinkronkan jam ESP32 melalui NTP. Waktu pengukuran memakai ISO 8601 dan jadwal harian memakai `Asia/Jakarta`. Saat mode live aktif, kirim header `Authorization: Bearer $DEVICE_TOKEN`. Tambahkan `Content-Type: application/json` untuk permintaan dengan body JSON.

| Endpoint | Operasi |
| --- | --- |
| `POST /api/device/telemetry` | Kirim telemetri terbaru. Pengukuran yang lebih lama diabaikan. |
| `POST /api/device/events` | Catat konsumsi, deteksi kamera, jadwal yang dieksekusi, atau kemacetan. ID event yang sama dicatat sekali. |
| `GET /api/device/schedules?feed=weighed` | Ambil `{ timeZone, schedules }` dengan ID, nama, jam `HH:mm`, porsi `grams`, dan `enabled`. Parameter menandakan firmware mendukung penakaran berat. Permintaan sketch uji menerima jadwal dalam keadaan jeda. |
| `POST /api/device/commands` | Ambil maksimal satu perintah dengan `id`, `kind`, `expiresAt`, dan `grams` atau `enabled`. Respons berbentuk `{ commands: [...] }`. |
| `POST /api/device/ack` | Kirim `id` dan `status` dengan nilai `completed` atau `failed`. Sertakan berat aktual `dispensedG` untuk pengeluaran yang terukur, termasuk hasil sebagian. |

### Contoh telemetri

```json
{
  "observedAt": "2026-11-23T09:12:04.000Z",
  "foodG": 74,
  "waterMl": 245,
  "waterLevel": 68,
  "pumpOn": true,
  "waterScale": "ready",
  "waterDistanceCm": 8.2,
  "lidClosed": true,
  "auger": "idle",
  "rssi": -54
}
```

`waterLevel` memakai persen dan `waterMl` menunjukkan volume pada wadah. Gunakan `null` ketika pengukuran itu belum tersedia. Pada sketch dua timbangan, `waterScale` bernilai `ready` saat volume tersedia. Status `offline`, `uncalibrated`, atau `range` mengirim `waterMl: null`. Kartu Tangki air menampilkan jarak ultrasonik `waterDistanceCm`. Firmware lama tanpa `waterScale` tetap dapat menampilkan jarak di OLED Air saat volume belum tersedia. Firmware pompa juga dapat melaporkan `pumpControl` dengan `mode` (`off`, `manual`, atau `auto`), `autoAvailable`, dan `fault` opsional (`tank` atau `timeout`). `pumpOn` menunjukkan keadaan keluaran pompa.

Nilai `auger` bisa `idle`, `feeding`, `reversing`, atau `jammed`. `rssi` bersifat opsional. Dashboard menampilkan status offline setelah 30 detik tanpa telemetri terbaru.

### Contoh event konsumsi terukur

```json
{
  "id": "3d33d8b0-741c-4c9c-9f60-ec16877971b9",
  "kind": "consumption",
  "observedAt": "2026-11-23T09:12:09.000Z",
  "foodG": 18.4,
  "waterMl": 12
}
```

- `cat_detected` dan `feeding_verified` menerima `confidence` (0–1) dan `snapshotJpeg` (JPEG base64 tanpa prefiks data URL, maksimal 192 KiB setelah dekode). `feeding_verified` juga bisa mencatat konsumsi terukur.
- Untuk `scheduled_feed`, kirim `dispensedG`. Gunakan `jam` untuk mencatat kemacetan. Grafik menjumlahkan event `consumption` dan `feeding_verified`. Kirim setiap delta konsumsi hanya sekali meski kamera dan sensor sama-sama melaporkannya.
- Perintah `feed` memakai target `grams` dari 10 hingga 100. Telemetri ESP32 mengirim `feedControl` dengan `armed: true` dan `scale: "ready"` saat penakaran siap. Perintah yang mengantre berlaku dua menit. Setelah ESP32 mengambil perintah pakan, batas konfirmasinya menjadi tiga menit. Jika konfirmasi belum sampai, perintah dapat dikirim ulang sesudah 15 detik dengan ID yang sama.
- Perintah `pump` dengan `enabled: true` memulai isi manual. `enabled: false` menghentikan pompa dan mode otomatis. Perintah `pump_auto` mengaktifkan isi otomatis pada perangkat yang melaporkan `autoAvailable: true`.
- Perintah `calibrate` menyimpan `point` untuk timbangan pakan, timbangan air, atau jarak tangki. Titik `food_reference` dan `water_reference` menyertakan `grams`. Sketch Live yang mendukung kalibrasi mengirim status `calibration` dan mengambil perintah melalui `/api/device/commands?calibrate=1`. Langkah kalibrasi berlaku 30 detik.
- Simpan ID perintah yang sudah mulai diproses secara persisten. Abaikan perintah kedaluwarsa dan kirim ulang konfirmasi untuk duplikat. Jalankan setiap jadwal sekali per ID per tanggal setempat.
- Telemetri bisa menyertakan `lidClosed` jika perangkat memiliki sensor tutup. API juga menerima kolom UV-C dari firmware lama.

### Sketch Live ESP32 DevKit

Buka folder [`PawSenseUji`](firmware/PawSenseUji/) di Arduino IDE. Simpan `FeedCycle.h` di folder yang sama dengan `PawSenseUji.ino`. Pilih **ESP32 Dev Module**, instal **ArduinoJson 7**, **U8g2**, dan **HX711 by Rob Tillaart** (diuji dengan versi `0.7.0`). Isi `WIFI_SSID`, `WIFI_PASSWORD`, dan `DEVICE_TOKEN` sebelum upload.

Setelah upload, sambungkan ESP32 ke charger USB. Tunggu hingga dashboard menampilkan **Terhubung** setelah ESP32 masuk Wi-Fi dan menyinkronkan jam. Buka **Perangkat → Kalibrasi sensor** saat menyiapkan sensor baru atau mengubah dudukannya. Kalibrasi tersimpan di ESP32 dan dimuat setiap perangkat menyala.

#### Dua load cell dan dua HX711

| Pin | HX711 pakan | HX711 air |
| --- | --- | --- |
| VCC | 3V3 | 3V3 |
| GND | GND | GND |
| DT / DOUT | D18 | D33 |
| SCK / CLK | D19 | D26 |

Gunakan satu modul per mangkuk. Hubungkan eksitasi ke E+/E− dan sinyal ke A+/A− sesuai panduan masing-masing load cell. Kencangkan ujung tetap ke rangka. Ujung bebas menahan platform. Pastikan selang, kabel dan dudukan tidak menekan mangkuk.

1. Saat pompa dan motor berhenti, buka **Perangkat → Kalibrasi sensor**, pilih **Pakan** atau **Air mangkuk**, lalu pasang mangkuk kosong. Tunggu stabil, pilih **Simpan titik nol**, dan tunggu konfirmasi ESP32.
2. Letakkan beban yang diketahui beratnya, misalnya 100 g. Masukkan berat nyata dalam gram dan pilih **Simpan beban acuan**. Tunggu konfirmasi sebelum mengangkat beban. Ulangi untuk timbangan lainnya. Setiap kali merekam titik nol dari web, selesaikan lagi langkah beban acuan.
3. Angkat beban dan bandingkan OLED dengan kartu di dashboard. OLED Pakan menampilkan gram dan OLED Air memperkirakan volume air tawar dari berat bersih (1 g ≈ 1 mL).

#### OLED air dan pompa

Pasang ultrasonik menghadap air di **tangki suplai**. TRIG ke D5. Dari ECHO 5 V pasang 1 kΩ ke titik D34 dan 1,8 kΩ dari titik itu ke GND. Gunakan resistor 1%. OLED pakan memakai SDA D21 dan SCL D17. OLED SSD1306 air memakai alamat `0x3C`, SDA **D16**, SCL **D4**, 3V3, dan GND.

Di **Kalibrasi sensor → Tangki**, simpan **jarak kosong** dan tunggu konfirmasi sebelum mengisi sampai batas penuh. Pilih **Simpan jarak penuh** saat permukaan tenang. Pada batas penuh, sisakan minimal 2 cm di bawah sensor. Kedua jarak harus berbeda minimal 2 cm.

##### Relay 5 V untuk pompa DC

Untuk modul pemicu High/Low, pilih jumper **L/LOW** dan gunakan transistor NPN seperti 2N2222 sebagai penghubung sinyal. GPIO25 mengaktifkan transistor dan transistor menarik `IN` relay ke GND. Ikuti pinout transistor yang digunakan.

| Sambungan | Tujuan |
| --- | --- |
| 5 V DC | `DC+` atau `VCC` relay |
| GND ESP32 dan negatif catu relay | `DC−` atau `GND` relay serta emitter 2N2222 |
| D25 melalui resistor 2,2 kΩ | Base 2N2222 |
| Resistor 10 kΩ | Antara base dan emitter 2N2222 |
| Collector 2N2222 | `IN` relay |
| Resistor 10 kΩ kedua | Dari `IN` ke `DC+` relay agar pemicu tetap HIGH saat transistor mati |
| Positif adaptor pompa | `COM` relay |
| `NO` relay | Positif pompa |
| Negatif pompa | Negatif adaptor pompa |

Pakai `COM` dan `NO` agar pompa mati saat relay belum aktif. Gunakan adaptor sesuai label tegangan pompa. Pasang dioda flyback paralel pada pompa dengan katoda bergaris ke positif pompa.

##### Driver MOSFET

Gunakan skema ini untuk pompa DC dua kabel dan MOSFET kanal-N yang bisa dikendalikan oleh sinyal **3,3 V aktif-HIGH**. Pilih MOSFET, dioda, dan adaptor DC sesuai tegangan serta arus start pompa. ESP32 bisa mendapat daya dari USB.

| Sambungan | Tujuan |
| --- | --- |
| ESP32 GPIO25 (D25) | Gate MOSFET melalui resistor 100–220 Ω |
| Resistor 10 kΩ | Antara gate dan source agar pompa berhenti saat boot |
| Source MOSFET | Negatif adaptor dan GND ESP32 |
| Drain MOSFET | Negatif pompa |
| Positif adaptor DC | Positif pompa |
| Dioda flyback paralel pada pompa | Katoda bergaris ke positif pompa, anoda ke negatif pompa |

##### Kontrol pompa di dashboard

1. Buka **Telemetri perangkat → Pompa air**. Dengan air menutupi inlet pompa dan tangki terkalibrasi minimal 20%, pilih **Nyalakan**. Pompa berjalan hingga tiga detik. Tombol **Matikan** membatalkan aktivasi yang masih mengantre atau menghentikan pompa jika sudah berjalan. Untuk isi manual tanpa pelampung, biarkan D32 kosong dan gunakan `BOWL_FLOAT_CONNECTED = false`.
2. Untuk isi otomatis, pasang satu sakelar pelampung di mangkuk pada batas isi yang diinginkan. Sambungkan kontak ke **GPIO32 (D32)** dan **GND**, lalu setel `BOWL_FLOAT_CONNECTED = true` dan upload. Kontak harus tersambung ke GND saat air rendah dan terbuka saat air mencapai batas. Periksa dua posisi dengan `STATUS` sebelum memberi daya ke pompa.
3. Pilih **Otomatis** di kartu **Pompa air**. Setelah pelampung menunjukkan air rendah selama 1,5 detik, pompa boleh mulai jika tangki mencukupi. Pompa berhenti saat pelampung terbuka, level tangki terlalu rendah, atau pembacaan tangki kedaluwarsa. Batas awal isi otomatis delapan detik menghentikan dan menonaktifkan mode otomatis jika pelampung masih rendah. Sesuaikan `PUMP_AUTO_LIMIT_MS` berdasarkan laju pompa dan kapasitas aman mangkuk setelah uji manual.

Posisikan batas minimum tangki di atas inlet pompa. Arahkan ujung keluaran selang di atas level air maksimum tangki dan mangkuk untuk mencegah sifon. Mode otomatis dimulai dalam keadaan mati setiap kali ESP32 dinyalakan.

#### Penakaran dan jadwal pakan

1. Kalibrasi timbangan pakan saat menyiapkan alat. Setiap dinyalakan, ESP32 memuat kalibrasi dari penyimpanan dan mengizinkan pemberian pakan otomatis jika penyimpanan siap. Beri daya melalui charger USB, lalu tunggu Wi-Fi, sinkronisasi jam, dan telemetri terbaru di dashboard.
2. Di dashboard, pilih **Beri pakan** atau atur jam dan target gram pada **Jadwal pakan**. Stepper memakai full-step dua kumparan dengan percepatan bertahap. Motor bergerak lebih lama saat pakan masih jauh dari target dan memperpendek gerakan saat sudah mendekati target. Perangkat menimbang di tiap jeda dan mencatat kenaikan berat pada riwayat.
3. Porsi boleh berhenti ketika berat kurang hingga 0,6 g dari target. Batas penakaran adalah 150 detik atau 10 putaran poros nominal. Motor juga berhenti saat timbangan kehilangan bacaan stabil atau pakan tidak bertambah. Untuk servis, `DISARM` menghentikan motor dan pompa serta menjeda pemberian pakan sampai `ARM` atau ESP32 dinyalakan ulang.
4. Setiap ID jadwal dijalankan maksimal sekali per tanggal WIB. ESP32 menyinkronkan jadwal saat koneksi tersedia. Riwayat menampilkan gram terukur atau peringatan bila pemberian pakan terhenti.

Untuk memeriksa poros secara lokal, jalankan `ARM` lalu `TEST MOTOR` dengan jalur pakan kosong. Uji mengirim 2.048 full-step secara kontinu. Itu sekitar satu putaran poros 28BYJ-48 dalam 8–9 detik. Hubungkan daya ULN2003 ke adaptor yang sesuai dengan tegangan tertulis pada motor dan satukan GND adaptor dengan GND ESP32.

### Cek telemetri pada ESP32

Sketch memprioritaskan telemetri saat terhubung dan mencoba ulang HTTPS otomatis setelah koneksi gagal. `Telemetri HTTP 200` di Serial Monitor berarti API menerima pengiriman. Dashboard menampilkan **Offline** jika telemetri terakhir lebih dari 30 detik.

- `ESP_ERR_HTTP_CONNECT` dan `HTTP -1` berarti ESP32 belum menerima respons HTTP. Kirim `STATUS` untuk melihat Wi-Fi, kekuatan sinyal, dan waktu pengiriman telemetri terakhir yang berhasil.
- Jika berat belum terbaca, periksa VCC, GND, DT, dan SCK. Untuk bacaan di luar rentang, pastikan mangkuk bertumpu bebas pada platform load cell, lalu ulangi kedua langkah di **Kalibrasi sensor**.
- Jika dashboard belum membaca jarak, periksa pembacaan ECHO ultrasonik. Jika jarak sudah terbaca, simpan jarak kosong dan penuh di **Kalibrasi sensor → Tangki** untuk mendapatkan persentase air.

### Opsi broker MQTT

Jalankan `npm run mqtt:bridge` di host yang selalu aktif dengan `DASHBOARD_URL`, `DEVICE_ID`, `DEVICE_TOKEN`, dan `MQTT_URL` (`mqtts://` atau `wss://`). Isi `MQTT_USERNAME` serta `MQTT_PASSWORD` jika broker membutuhkannya. Gunakan ACL broker untuk membatasi feeder ke topik masuk dan keluar miliknya. Konfigurasi contoh ada di [.env.example](.env.example).

| Topik dalam `pawsense/{DEVICE_ID}/` | Arah | Payload |
| --- | --- | --- |
| `telemetry` | ESP32 → bridge | JSON telemetri |
| `events` | ESP32 → bridge | JSON event dan snapshot |
| `ack` | ESP32 → bridge | JSON konfirmasi perintah |
| `commands` | Bridge → ESP32 | Satu perintah JSON per pesan, tanpa retain |
| `schedules` | Bridge → ESP32 | `{ timeZone, schedules }`, retained, mengganti daftar lokal |

Gunakan QoS 1. Untuk koneksi HTTPS langsung, ESP32 mengambil jadwal dan perintah sendiri. Untuk MQTT, bridge menyinkronkan keduanya lewat API. Browser memperbarui tampilan kira-kira setiap 3,5 detik. Ukur latensi perangkat saat integrasi hardware.
