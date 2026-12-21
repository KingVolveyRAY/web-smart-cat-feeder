"use client";

import { useState, type FormEvent } from "react";
import { Camera, Minus, Plus, Waves } from "lucide-react";
import {
  CALIBRATION_MAX_G, calibrationPointLabels, formatNumber, formatShortDate, formatTime, PORTION_MAX, PORTION_MIN,
  type Activity, type CalibrationCommand, type PumpCommand, type Schedule, type ScheduleInput, type Telemetry,
} from "@/lib/model";
import { Dialog, Status } from "./primitives";

export type Modal =
  | { kind: "feed" | "pump" | "calibration" | "help" | "snapshots" | "login" }
  | { kind: "schedule"; item?: Schedule }
  | { kind: "delete"; item: Schedule };

type SubmitState = { busy: boolean; error: string };

function FormError({ error }: { error: string }) {
  return error ? <p className="form-error" role="alert">{error}</p> : null;
}

export function FeedDialog({ demo, blocked, busy, error, onClose, onSubmit }: SubmitState & {
  demo: boolean; blocked: string; onClose: () => void; onSubmit: (grams: number) => void;
}) {
  const [grams, setGrams] = useState("30");
  const adjust = (difference: number) => setGrams(String(Math.min(PORTION_MAX, Math.max(PORTION_MIN, (Number(grams) || 0) + difference))));
  return (
    <Dialog title="Beri pakan" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (!blocked && !busy) onSubmit(Number(grams)); }}>
        <p className="dialog-description">{demo ? "Coba pengeluaran pakan dalam simulasi." :
          blocked || "Stepper menambah pakan sampai berat porsi terukur."}</p>
        <label className="field-label" htmlFor="feed-grams">Target porsi (g)</label>
        <div className="portion-stepper">
          <button type="button" className="icon-button" aria-label="Kurangi 5 gram" onClick={() => adjust(-5)}><Minus size={19} /></button>
          <input id="feed-grams" aria-label="Target porsi (g)" type="number" inputMode="numeric" required autoFocus
            min={PORTION_MIN} max={PORTION_MAX} value={grams} onChange={(event) => setGrams(event.target.value)} />
          <button type="button" className="icon-button" aria-label="Tambah 5 gram" onClick={() => adjust(5)}><Plus size={19} /></button>
        </div>
        <div className="portion-options" aria-label="Pilihan porsi">
          {[20, 30, 50].map((portion) => <button key={portion} type="button" className="button subtle compact"
            aria-pressed={grams === String(portion)} onClick={() => setGrams(String(portion))}>{portion} g</button>)}
        </div>
        <FormError error={error} />
        <div className="dialog-actions">
          <button type="button" className="button quiet" onClick={onClose}>Batal</button>
          <button type="submit" className="button primary" disabled={busy || Boolean(blocked)}>
            {busy ? "Mengirim…" : demo ? "Simulasikan pakan" : "Kirim perintah"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const calibrationSensors = {
  food: { label: "Pakan", zero: "food_zero", reference: "food_reference", saved: "foodZero" },
  water: { label: "Air mangkuk", zero: "water_zero", reference: "water_reference", saved: "waterZero" },
  tank: { label: "Tangki", zero: "tank_empty", reference: "tank_full", saved: "tankEmpty" },
} as const;

export function CalibrationDialog({ telemetry, online, activities, busy, error, onClose, onSubmit }: SubmitState & {
  telemetry: Telemetry | null; online: boolean; activities: Activity[];
  onClose: () => void; onSubmit: (command: CalibrationCommand) => void;
}) {
  const [sensor, setSensor] = useState<keyof typeof calibrationSensors>("food");
  const [grams, setGrams] = useState("100");
  const points = calibrationSensors[sensor];
  const tank = sensor === "tank";
  const calibration = telemetry?.calibration;
  const zeroSaved = calibration?.[points.saved] ?? false;
  const pending = activities.some(({ status }) => status === "queued" || status === "sent");
  const latest = activities.find(({ kind, point }) => kind === "calibrate" && (point === points.zero || point === points.reference));
  const scaleStatus = sensor === "food" ? telemetry?.feedControl?.scale : telemetry?.waterScale;
  const distance = telemetry?.waterDistanceCm;
  const readingReady = tank ? distance !== undefined : scaleStatus !== undefined && scaleStatus !== "offline";
  let blocked = "";
  if (!online || !telemetry) blocked = "Tunggu ESP32 terhubung ke dashboard.";
  else if (!calibration) blocked = "Unggah sketch PawSense terbaru untuk membuka kalibrasi web.";
  else if (telemetry.auger !== "idle" || telemetry.pumpOn || telemetry.pumpControl?.mode !== "off") {
    blocked = "Kalibrasi bisa dimulai saat motor pakan dan pompa berhenti.";
  } else if (!readingReady) blocked = tank ? "Menunggu jarak dari ultrasonik tangki." : "Menunggu bacaan HX711 pada mangkuk ini.";
  const disabled = busy || pending || Boolean(blocked);
  let result = "";
  if (busy || pending) result = "Tunggu konfirmasi ESP32 sebelum mengubah isi wadah.";
  else if (latest?.status === "completed" && latest.point) result = `${calibrationPointLabels[latest.point]} tersimpan.`;
  else if (latest?.status === "expired") result = "Waktu pengiriman habis. Coba lagi saat perangkat terhubung.";
  else if (latest?.status === "failed") {
    result = tank ? "Titik belum tersimpan. Gunakan jarak kosong minimal 2 cm lebih jauh dari jarak penuh." :
      "Titik belum tersimpan. Periksa posisi mangkuk dan tunggu beban stabil.";
  }

  return (
    <Dialog title="Kalibrasi sensor" onClose={onClose}>
      <div className="segmented calibration-sensors" role="group" aria-label="Sensor yang dikalibrasi">
        {Object.entries(calibrationSensors).map(([key, { label }]) => <button key={key} type="button"
          aria-pressed={sensor === key} onClick={() => setSensor(key as keyof typeof calibrationSensors)}>{label}</button>)}
      </div>
      <div className="calibration-steps">
        {blocked && <p className="dialog-description" role="status">{blocked}</p>}
        {tank && distance !== undefined && <p className="dialog-description">Jarak terukur {formatNumber(distance)} cm</p>}
        <div className="schedule-form">
          <p className="dialog-description">{tank ? "Kosongkan tangki sampai batas terendah yang bisa dipakai pompa." :
            "Pasang mangkuk kosong pada timbangan, lalu tunggu sampai stabil."}</p>
          <button type="button" className="button subtle" disabled={disabled}
            onClick={() => onSubmit({ kind: "calibrate", point: points.zero })}>
            {tank ? "Simpan jarak kosong" : "Simpan titik nol"}
          </button>
        </div>
        <form className="schedule-form" onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !zeroSaved) return;
          onSubmit(tank ? { kind: "calibrate", point: points.reference } :
            { kind: "calibrate", point: points.reference, grams: Number(grams) });
        }}>
          <p className="dialog-description">{tank ? "Setelah titik kosong tersimpan, isi tangki sampai batas penuh dan tunggu permukaan tenang." :
            "Setelah titik nol tersimpan, taruh beban yang beratnya diketahui di mangkuk."}</p>
          {!tank && <label htmlFor="calibration-grams">Berat acuan (g)
            <input id="calibration-grams" type="number" required min={1} max={CALIBRATION_MAX_G} step="any"
              value={grams} onChange={(event) => setGrams(event.target.value)} />
          </label>}
          <button type="submit" className="button primary" disabled={disabled || !zeroSaved}>
            {tank ? "Simpan jarak penuh" : "Simpan beban acuan"}
          </button>
        </form>
      </div>
      <p className="calibration-result" role="status">{result}</p>
      <FormError error={error} />
    </Dialog>
  );
}

export function ScheduleDialog({ item, busy, error, onClose, onSubmit }: SubmitState & {
  item?: Schedule; onClose: () => void; onSubmit: (schedule: ScheduleInput) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSubmit({ label: String(fields.get("label")).trim(), time: String(fields.get("time")),
      grams: Number(fields.get("grams")), enabled: item?.enabled ?? true });
  }
  return (
    <Dialog title={item ? "Edit jadwal pakan" : "Tambah jadwal pakan"} onClose={onClose}>
      <form className="schedule-form" onSubmit={submit}>
        <label>Nama jadwal<input required autoFocus name="label" placeholder="Contoh: Pakan sore" maxLength={40} defaultValue={item?.label} /></label>
        <div className="form-columns">
          <label>Jam (WIB)<input required type="time" name="time" defaultValue={item?.time ?? "17:00"} /></label>
          <label>Porsi (g)<input required type="number" name="grams" inputMode="numeric"
            min={PORTION_MIN} max={PORTION_MAX} defaultValue={item?.grams ?? 30} /></label>
        </div>
        <FormError error={error} />
        <div className="dialog-actions">
          <button type="button" className="button quiet" onClick={onClose}>Batal</button>
          <button type="submit" className="button primary" disabled={busy}>{busy ? "Menyimpan…" : "Simpan jadwal"}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function PumpDialog({ online, pumpOn, busy, error, onClose, onSubmit }: SubmitState & {
  online: boolean; pumpOn: boolean; onClose: () => void; onSubmit: (command: PumpCommand) => void;
}) {
  return (
    <Dialog title={pumpOn ? "Hentikan sirkulasi?" : "Nyalakan sirkulasi?"} onClose={onClose}>
      <p className="dialog-description">{online ?
        "ESP32 akan melaporkan hasil perintah dan status pompa melalui telemetri." : "Perangkat belum mengirim telemetri terbaru."}</p>
      <FormError error={error} />
      <div className="dialog-actions">
        <button type="button" className="button quiet" onClick={onClose}>Batal</button>
        <button type="button" className="button primary" disabled={busy || !online} onClick={() => onSubmit({ kind: "pump", enabled: !pumpOn })}>
          <Waves size={16} />{busy ? "Mengirim…" : pumpOn ? "Hentikan pompa" : "Nyalakan pompa"}
        </button>
      </div>
    </Dialog>
  );
}

export function DeleteDialog({ item, busy, error, onClose, onSubmit }: SubmitState & {
  item: Schedule; onClose: () => void; onSubmit: () => void;
}) {
  return (
    <Dialog title="Hapus jadwal?" onClose={onClose}>
      <p className="dialog-description"><strong>{item.label}</strong> pada {item.time} WIB akan dihapus.</p>
      <FormError error={error} />
      <div className="dialog-actions">
        <button type="button" className="button quiet" onClick={onClose}>Batal</button>
        <button type="button" className="button danger" disabled={busy} onClick={onSubmit}>{busy ? "Menghapus…" : "Hapus jadwal"}</button>
      </div>
    </Dialog>
  );
}

export function LoginDialog({ busy, error, onClose, onSubmit }: SubmitState & {
  onClose: () => void; onSubmit: (key: string) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(String(new FormData(event.currentTarget).get("key")));
  }
  return (
    <Dialog title="Masuk ke perangkat" onClose={onClose}>
      <p className="dialog-description">Masukkan kunci akses dashboard yang disetel oleh pemilik perangkat.</p>
      <form className="schedule-form" onSubmit={submit}>
        <label>Kunci akses<input type="password" name="key" autoComplete="current-password" autoFocus required maxLength={256} /></label>
        <FormError error={error} />
        <div className="dialog-actions"><button type="submit" className="button primary" disabled={busy}>{busy ? "Memeriksa…" : "Masuk"}</button></div>
      </form>
    </Dialog>
  );
}

export function GalleryDialog({ snapshots, demo, onClose }: { snapshots: Activity[]; demo: boolean; onClose: () => void }) {
  const [selected, setSelected] = useState(snapshots[0]?.id);
  const current = snapshots.find(({ id }) => id === selected) ?? snapshots[0];
  return (
    <Dialog title="Riwayat snapshot" onClose={onClose}>
      {current ? <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="gallery-image" src={current.snapshot} alt={demo ? "Ilustrasi snapshot simulasi" : "Snapshot dari kamera feeder"} />
        <p className="gallery-caption"><Camera size={16} />{formatShortDate(current.at)} · {formatTime(current.at)} WIB
          {demo && <Status tone="violet" dot={false}>Simulasi</Status>}</p>
        {snapshots.length > 1 && <ul className="gallery-list">
          {snapshots.map((item) => <li key={item.id}><button type="button" className="button subtle compact" aria-pressed={current.id === item.id}
            onClick={() => setSelected(item.id)}>{formatShortDate(item.at)} · {formatTime(item.at)} WIB</button></li>)}
        </ul>}
      </> : <p className="dialog-description">Belum ada foto dari perangkat.</p>}
    </Dialog>
  );
}

export function HelpDialog({ deviceId, demo, onClose }: { deviceId: string; demo: boolean; onClose: () => void }) {
  return (
    <Dialog title="Panduan koneksi" onClose={onClose}>
      <p className="dialog-description">{demo ? "Dashboard sedang memakai data simulasi. Aktifkan mode live saat perangkat siap." :
        "Perangkat dapat terhubung langsung lewat HTTPS atau melalui broker MQTT."}</p>
      <ol className="help-list">
        <li>Sambungkan database Neon dan jalankan <code>npm run db:migrate</code>.</li>
        <li>Setel mode live, ID <code>{deviceId}</code>, dan dua kunci akses di server.</li>
        <li>Arahkan ESP32 ke API perangkat, atau jalankan bridge MQTT pada mesin yang selalu aktif.</li>
      </ol>
      <p className="dialog-description">Format payload, topik MQTT, dan variabel tersedia di README proyek.</p>
    </Dialog>
  );
}
