"use client";

import { useState } from "react";
import {
  CalendarClock, CircuitBoard, Clock3, Droplet, History, Pencil, Plus, ScanLine, ShieldCheck, Soup,
  Trash2, TriangleAlert, Waves, Wifi,
} from "lucide-react";
import {
  calibrationPointLabels, feedUnavailable, formatNumber, formatShortDate, formatTime, upcomingSchedule,
  type Activity, type Schedule, type Telemetry,
} from "@/lib/model";
import { Card, Heading, Status } from "./primitives";

export function Schedules({ schedules, now, busy, onEdit, onToggle, onDelete }: {
  schedules: Schedule[];
  now: Date;
  busy: boolean;
  onEdit: (item?: Schedule) => void;
  onToggle: (item: Schedule) => void;
  onDelete: (item: Schedule) => void;
}) {
  const next = upcomingSchedule(schedules, now);
  return (
    <Card id="jadwal" className="schedule-card" hover={false}>
      <div className="panel-heading">
        <div><Heading lines={["Jadwal pakan"]} /><p>Pemberian otomatis setiap hari · WIB</p></div>
        <button type="button" className="button subtle compact" onClick={() => onEdit()}><Plus size={17} /> Tambah</button>
      </div>
      {next && <div className="next-schedule"><Clock3 size={17} /><span>Berikutnya</span>
        <strong>{next.day}, {next.schedule.time} WIB</strong><span>{next.schedule.grams} g</span></div>}
      {schedules.length ? <ul className="schedule-list">
        {schedules.map((item) => <li key={item.id}>
          <span className="schedule-time">{item.time}</span>
          <span className="schedule-description"><strong>{item.label}</strong><span>{item.grams} g</span></span>
          <div className="schedule-actions">
            <button type="button" className="switch" role="switch" aria-checked={item.enabled} aria-label={item.label}
              disabled={busy} onClick={() => onToggle(item)}><span /></button>
            <button type="button" className="icon-button small" aria-label={"Edit " + item.label} onClick={() => onEdit(item)}><Pencil size={15} /></button>
            <button type="button" className="icon-button small delete-action" aria-label={"Hapus " + item.label}
              onClick={() => onDelete(item)}><Trash2 size={15} /></button>
          </div>
        </li>)}
      </ul> : <div className="empty"><CalendarClock size={27} /><p>Belum ada jadwal pakan.</p></div>}
    </Card>
  );
}

const stateLabels = {
  queued: ["Mengantre", "amber"],
  sent: ["Dikirim", "violet"],
  completed: ["Selesai", "mint"],
  failed: ["Gagal", "red"],
  expired: ["Kedaluwarsa", "red"],
} as const;

export function activityDescription(item: Activity) {
  switch (item.kind) {
    case "feed": return {
      name: "Pakan manual", icon: Soup, tone: "violet",
      detail: item.dispensedG === undefined ? item.grams + " g diminta" :
        item.dispensedG > 0 ? formatNumber(item.dispensedG) + " g terukur" : "Pakan belum terukur",
    };
    case "pump": return {
      name: item.enabled ? "Nyalakan pompa" : "Hentikan pompa", icon: Waves, tone: "blue",
      detail: "Perintah manual",
    };
    case "pump_auto": return { name: "Aktifkan isi otomatis", icon: Waves, tone: "blue", detail: "Pompa air" };
    case "calibrate": return {
      name: "Kalibrasi sensor", icon: CircuitBoard, tone: "violet", detail: item.point ? calibrationPointLabels[item.point] : "Perangkat",
    };
    case "scheduled_feed": return {
      name: "Pakan terjadwal", icon: CalendarClock, tone: "violet",
      detail: item.dispensedG ? formatNumber(item.dispensedG) + " g terukur" : "Pakan belum terukur",
    };
    case "feeding_verified": return {
      name: "Makan terverifikasi", icon: ScanLine, tone: "mint",
      detail: item.foodG === undefined ? "Deteksi kamera" : formatNumber(item.foodG) + " g dikonsumsi",
    };
    case "cat_detected": return {
      name: "Kucing terdeteksi", icon: ScanLine, tone: "mint", detail: "Deteksi kamera",
    };
    case "consumption": return {
      name: item.foodG ? "Konsumsi tercatat" : "Air diminum",
      icon: item.foodG ? Soup : Droplet, tone: item.foodG ? "violet" : "blue",
      detail: [
        item.foodG ? formatNumber(item.foodG) + " g pakan" : "",
        item.waterMl ? formatNumber(item.waterMl) + " mL air" : "",
      ].filter(Boolean).join(" · "),
    };
    case "jam": return {
      name: "Pemberian pakan terhenti", icon: TriangleAlert, tone: "amber",
      detail: item.dispensedG ? formatNumber(item.dispensedG) + " g terukur" : "Periksa motor dan timbangan",
    };
  }
}

const activityFilters = [
  { name: "Semua", test: () => true },
  { name: "Pakan", test: (item: Activity) => ["feed", "scheduled_feed", "jam"].includes(item.kind) || Boolean(item.foodG) },
  { name: "Air", test: (item: Activity) => item.kind === "pump" || item.kind === "pump_auto" || (item.waterMl ?? 0) > 0 },
  { name: "Kamera", test: (item: Activity) => ["feeding_verified", "cat_detected"].includes(item.kind) },
];

export function HistoryPanel({ activities }: { activities: Activity[] }) {
  const [filter, setFilter] = useState("Semua");
  const [expanded, setExpanded] = useState(false);
  const shown = activities.filter(activityFilters.find((item) => item.name === filter)!.test);
  return (
    <Card id="riwayat" className="history-card" hover={false} delay={0.05}>
      <div className="panel-heading">
        <div><Heading lines={["Riwayat aktivitas"]} /><p>Perintah perangkat dan hasil deteksi</p></div>
        <span className="panel-icon"><History size={18} /></span>
      </div>
      <div className="segmented history-filters" role="group" aria-label="Filter aktivitas">
        {activityFilters.map(({ name }) => <button key={name} type="button" aria-pressed={filter === name}
          onClick={() => { setFilter(name); setExpanded(false); }}>{name}</button>)}
      </div>
      {shown.length ? <ul className="timeline">
        {shown.slice(0, expanded ? shown.length : 4).map((item) => {
          const { name, tone, icon: Icon, detail } = activityDescription(item);
          const state = item.kind === "feed" && item.status === "completed" && !item.dispensedG
            ? ["Belum terukur", "amber"] as const : item.status ? stateLabels[item.status] : null;
          return <li key={item.id}>
            <span className={"timeline-icon tone-" + tone}><Icon size={17} /></span>
            <div className="timeline-copy"><strong>{name}</strong><small>{detail}</small></div>
            <div className="timeline-time"><time dateTime={item.at}>{formatShortDate(item.at)} · {formatTime(item.at)}</time>
              {state && <Status tone={state[1]} dot={false}>{state[0]}</Status>}</div>
          </li>;
        })}
      </ul> : <div className="empty"><History size={26} /><p>Tidak ada aktivitas dalam filter ini.</p></div>}
      {shown.length > 4 && <button type="button" className="text-action" onClick={() => setExpanded((value) => !value)}>
        {expanded ? "Tampilkan lebih sedikit" : "Tampilkan semua (" + shown.length + ")"}
      </button>}
    </Card>
  );
}

const augerLabels = { idle: "Siaga", feeding: "Mengeluarkan pakan", reversing: "Auto-reverse", jammed: "Macet" };

export function DevicePanel({ deviceId, telemetry, online, demo, onLegacyPump, onCalibration, onHelp }: {
  deviceId: string;
  telemetry: Telemetry | null;
  online: boolean;
  demo: boolean;
  onLegacyPump?: () => void;
  onCalibration?: () => void;
  onHelp: () => void;
}) {
  const feedBlock = demo ? "" : feedUnavailable(telemetry, online);
  const items = [
    { label: "Ulir pakan", icon: CircuitBoard, value: telemetry && augerLabels[telemetry.auger], warning: telemetry?.auger === "jammed" },
    { label: "Penakaran pakan", icon: ShieldCheck, value: demo ? "Simulasi" : feedBlock || "Siap", warning: Boolean(feedBlock) },
    { label: "Pompa air", icon: Waves, value: telemetry && (telemetry.pumpOn ? "Aktif" : "Berhenti") },
    { label: "Sinyal Wi-Fi", icon: Wifi, value: telemetry?.rssi !== undefined ? telemetry.rssi + " dBm" : null },
  ];

  return (
    <Card id="perangkat" className="device-card" hover={false}>
      <div className="panel-heading">
        <div><Heading lines={["Status perangkat"]} /><p>{deviceId} · ESP32 DevKit</p></div>
        <Status tone={demo ? "violet" : online ? "mint" : "muted"}>{demo ? "Simulasi" : online ? "Terhubung" : "Offline"}</Status>
      </div>
      <dl className="device-grid">{items.map(({ label, icon: Icon, value, warning }) => (
        <div key={label}><dt><Icon size={16} />{label}</dt><dd className={warning ? "warning-text" : undefined}>{value ?? "—"}</dd></div>
      ))}</dl>
      <div className="device-actions">
        {onLegacyPump ? <button type="button" className="button subtle" onClick={onLegacyPump}><Waves size={17} /> Sirkulasi lama</button> :
          <a className="button subtle" href="#pompa-air"><Waves size={17} /> Atur pompa</a>}
        {onCalibration && <button type="button" className="button subtle" onClick={onCalibration}><CircuitBoard size={17} /> Kalibrasi sensor</button>}
        <button type="button" className="button quiet" onClick={onHelp}>Panduan koneksi</button>
      </div>
    </Card>
  );
}
