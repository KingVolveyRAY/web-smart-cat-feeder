"use client";

import { useState, type FormEvent } from "react";
import { Camera, Minus, Plus, Waves } from "lucide-react";
import {
  formatShortDate, formatTime, PORTION_MAX, PORTION_MIN, pumpFaultMessages, WATER_ALERT_LEVEL,
  type Activity, type PumpCommand, type PumpControl, type Schedule, type ScheduleInput, type Telemetry,
} from "@/lib/model";
import { Dialog, Status } from "./primitives";

export type Modal =
  | { kind: "feed" | "pump" | "help" | "snapshots" | "login" }
  | { kind: "schedule"; item?: Schedule }
  | { kind: "delete"; item: Schedule };

type SubmitState = { busy: boolean; error: string };

function FormError({ error }: { error: string }) {
  return error ? <p className="form-error" role="alert">{error}</p> : null;
}

export function FeedDialog({ demo, online, busy, error, onClose, onSubmit }: SubmitState & {
  demo: boolean; online: boolean; onClose: () => void; onSubmit: (grams: number) => void;
}) {
  const [grams, setGrams] = useState("30");
  const adjust = (difference: number) => setGrams(String(Math.min(PORTION_MAX, Math.max(PORTION_MIN, (Number(grams) || 0) + difference))));
  return (
    <Dialog title="Beri pakan" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSubmit(Number(grams)); }}>
        <p className="dialog-description">{demo ? "Coba pengeluaran pakan dalam simulasi." : online ?
          "Perangkat akan menakar porsi berdasarkan berat di mangkuk." : "Tunggu telemetri terbaru sebelum mengirim perintah."}</p>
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
          <button type="submit" className="button primary" disabled={busy || !(demo || online)}>
            {busy ? "Mengirim…" : demo ? "Simulasikan pakan" : "Kirim perintah"}
          </button>
        </div>
      </form>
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

export function PumpDialog({ demo, online, telemetry, busy, error, onClose, onSubmit }: SubmitState & {
  demo: boolean; online: boolean; telemetry: Telemetry | null; onClose: () => void; onSubmit: (command: PumpCommand) => void;
}) {
  const pumpOn = telemetry?.pumpOn ?? false;
  const control: PumpControl | undefined = telemetry?.pumpControl ??
    (demo ? { mode: pumpOn ? "auto" : "off", autoAvailable: true } : undefined);
  const canSend = !busy && (demo || online);
  if (control) {
    const level = telemetry?.waterLevel ?? null;
    const tankReady = level !== null && level >= WATER_ALERT_LEVEL;
    return (
      <Dialog title="Atur pompa air" onClose={onClose}>
        <p className="dialog-description">
          {control.mode === "auto" ? "Mode otomatis aktif. Pompa mengikuti pelampung mangkuk." :
            "Isi manual menjalankan pompa hingga 3 detik."}
        </p>
        {!control.autoAvailable && <p className="dialog-description">Aktifkan pelampung mangkuk pada sketch untuk memakai mode otomatis.</p>}
        {!online && !demo && <p className="dialog-description">Tunggu telemetri perangkat terbaru.</p>}
        {!tankReady && <p className="dialog-description">Cek kalibrasi dan pastikan tangki berisi minimal {WATER_ALERT_LEVEL}%.</p>}
        <FormError error={error || (control.fault ? pumpFaultMessages[control.fault] : "")} />
        <div className="dialog-actions">
          <button type="button" className="button quiet" disabled={!canSend || (!pumpOn && control.mode === "off")}
            onClick={() => onSubmit({ kind: "pump", enabled: false })}>Hentikan</button>
          <button type="button" className="button subtle" disabled={!canSend || pumpOn || !control.autoAvailable || control.mode === "auto"}
            onClick={() => onSubmit({ kind: "pump_auto" })}>Aktifkan otomatis</button>
          <button type="button" className="button primary" disabled={!canSend || !tankReady || pumpOn}
            onClick={() => onSubmit({ kind: "pump", enabled: true })}><Waves size={16} /> Isi manual</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={pumpOn ? "Hentikan sirkulasi?" : "Nyalakan sirkulasi?"} onClose={onClose}>
      <p className="dialog-description">{demo ? "Status pompa akan berubah pada simulasi." : online ?
        "ESP32 akan melaporkan hasil perintah dan status pompa melalui telemetri." : "Perangkat belum mengirim telemetri terbaru."}</p>
      <FormError error={error} />
      <div className="dialog-actions">
        <button type="button" className="button quiet" onClick={onClose}>Batal</button>
        <button type="button" className="button primary" disabled={!canSend} onClick={() => onSubmit({ kind: "pump", enabled: !pumpOn })}>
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
