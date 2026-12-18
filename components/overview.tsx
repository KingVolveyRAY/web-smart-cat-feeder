"use client";

import {
  ArrowUpRight, Bell, CalendarClock, Camera, ChevronRight, CircuitBoard, Droplet, HeartPulse, History, LayoutGrid,
  LockKeyhole, PawPrint, Radio, Soup, Terminal, Waves, Wifi, WifiOff,
} from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  feedFaultMessages, formatDate, formatNumber, formatTime, pumpFaultMessages, WATER_ALERT_LEVEL,
  type DashboardData, type PumpCommand, type PumpControl, type Telemetry,
} from "@/lib/model";
import { Card, Heading, Status } from "./primitives";

const links = [
  { id: "ringkasan", label: "Ringkasan", icon: LayoutGrid },
  { id: "jadwal", label: "Jadwal pakan", icon: CalendarClock },
  { id: "riwayat", label: "Riwayat", icon: History },
  { id: "kamera", label: "Kamera AI", icon: Camera },
  { id: "nafsu-makan", label: "Nafsu makan", icon: HeartPulse },
  { id: "perangkat", label: "Perangkat", icon: CircuitBoard },
];

export function Brand() {
  return (
    <a href="#ringkasan" className="brand" aria-label="PawSense, ringkasan">
      <span className="brand-icon"><PawPrint size={22} strokeWidth={2.3} /></span>
      <span><strong>Paw<span>Sense</span></strong><small>Smart Cat Feeder</small></span>
    </a>
  );
}

function Nav({ current, onNavigate }: { current: string; onNavigate: (id: string) => void }) {
  return (
    <nav aria-label="Navigasi dashboard">
      {links.map(({ id, label, icon: Icon }) => (
        <a key={id} href={"#" + id} className={current === id ? "selected" : ""} aria-current={current === id ? "location" : undefined}
          onClick={() => onNavigate(id)}>
          <Icon size={18} strokeWidth={1.8} /> <span>{label}</span>
        </a>
      ))}
    </nav>
  );
}

export function Sidebar({ current, data, online, onNavigate, onHelp }: {
  current: string;
  data: DashboardData;
  online: boolean;
  onNavigate: (id: string) => void;
  onHelp: () => void;
}) {
  return (
    <aside className="sidebar">
      <Brand />
      <Nav current={current} onNavigate={onNavigate} />
      <div className="sidebar-end">
        <a href="#perangkat" className="device-link" onClick={() => onNavigate("perangkat")}>
          <div className="device-link-top"><span className="device-icon"><Radio size={19} /></span><ChevronRight className="device-link-arrow" size={15} /></div>
          <strong>{data.deviceId.replace(/^feeder-/i, "Feeder ")}</strong>
          <span className="device-link-sub"><i className={data.mode === "demo" || online ? "online-dot" : "offline-dot"} />
            {data.mode === "demo" ? "Perangkat simulasi" : online ? "ESP32 terhubung" : "ESP32 offline"}
          </span>
        </a>
        <button className="sidebar-help" type="button" onClick={onHelp}><Terminal size={17} /> Panduan koneksi</button>
      </div>
    </aside>
  );
}

export function makeAlerts(data: DashboardData, online: boolean, authorized: boolean) {
  const alerts: string[] = [];
  if (data.mode === "live" && authorized && !online) alerts.push("Perangkat belum mengirim telemetri terbaru.");
  const telemetry = data.telemetry;
  if (telemetry) {
    if (telemetry.waterLevel !== null && telemetry.waterLevel < WATER_ALERT_LEVEL) {
      alerts.push("Level tangki air di bawah 20%. Isi ulang air minum.");
    }
    if (telemetry.pumpControl?.fault) alerts.push(pumpFaultMessages[telemetry.pumpControl.fault]);
    if (telemetry.feedControl?.fault) alerts.push(feedFaultMessages[telemetry.feedControl.fault]);
    if (telemetry.auger === "jammed") alerts.push("Ulir pakan terdeteksi macet. Periksa perangkat.");
    if (telemetry.lidClosed === false && telemetry.feedControl) {
      alerts.push("Tutup tangki pakan terbuka. Periksa interlock di perangkat.");
    }
  }
  return alerts;
}

export function Topbar({ current, demo, online, now, alerts, authorized, onNavigate, onSession }: {
  current: string;
  demo: boolean;
  online: boolean;
  now: Date;
  alerts: string[];
  authorized: boolean;
  onNavigate: (id: string) => void;
  onSession: () => void;
}) {
  const [notifications, setNotifications] = useState(false);
  const active = links.find((link) => link.id === current) ?? links[0];

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="breadcrumb"><span>Dashboard</span><ChevronRight size={15} /><strong>{active.label}</strong></div>
        <div className="mobile-brand"><Brand /></div>
        <div className="topbar-actions">
          <span className="topbar-date"><CalendarClock size={16} /> {formatDate(now)}</span>
          {demo ? <Status tone="violet">Mode demo</Status> :
            <Status tone={online ? "mint" : "muted"}>{online ? "Terhubung" : "Offline"}</Status>}
          {!demo && <button className="icon-button" type="button" onClick={onSession} aria-label={authorized ? "Keluar" : "Masuk"}>
            <LockKeyhole size={18} />
          </button>}
          <div className="notification-anchor" onKeyDown={(event) => { if (event.key === "Escape") setNotifications(false); }}>
            <button className="icon-button notification-button" type="button" aria-label="Notifikasi" aria-expanded={notifications}
              aria-controls="notifications" onClick={() => setNotifications((open) => !open)}>
              <Bell size={18} />
              {alerts.length > 0 && <span className="notification-dot" />}
            </button>
            {notifications && <section className="notification-popover" id="notifications" aria-label="Pemberitahuan perangkat">
              <strong>Notifikasi perangkat</strong>
              {alerts.length ? <ul>{alerts.map((alert) => <li key={alert}>{alert}</li>)}</ul> :
                <p>{demo || authorized ? "Belum ada peringatan." : "Masuk untuk melihat peringatan."}</p>}
              <a href="#perangkat" className="text-action" onClick={() => { onNavigate("perangkat"); setNotifications(false); }}>Lihat perangkat <ArrowUpRight size={14} /></a>
            </section>}
          </div>
        </div>
      </div>
      <div className="mobile-nav"><Nav current={current} onNavigate={onNavigate} /></div>
    </header>
  );
}

const catGreetingMs = 2600;

function CatGreeting() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setActive(false), catGreetingMs);
    return () => window.clearTimeout(timer);
  }, [active]);

  return (
    <>
      <div className="hero-cat-visit" data-active={active} aria-hidden="true"
        style={{ "--hero-cat-duration": catGreetingMs + "ms" } as CSSProperties}>
        <div className="hero-cat-sprite"><span className="hero-cat-lick" /></div>
      </div>
      <button className="button quiet compact hero-greet" type="button" onClick={() => setActive(true)}>
        <PawPrint size={16} /> Sapa kucing
      </button>
    </>
  );
}

export function Hero({ onFeed, onNavigate }: { onFeed: () => void; onNavigate: (id: string) => void }) {
  return (
    <section className="hero" id="ringkasan" aria-labelledby="hero-title">
      <div className="hero-scene" aria-hidden="true" />
      <div className="hero-content">
        <span className="hero-kicker"><span /> SMART FEEDER &amp; WATERER</span>
        <Heading className="hero-title" level={1} id="hero-title" lines={["Pantau si kecil,", "dari mana saja."]} />
        <p>Atur porsi makan, pantau air minum, dan lihat aktivitas kucingmu.</p>
        <div className="hero-actions">
          <button type="button" className="button primary" onClick={onFeed}><Soup size={18} /> Beri pakan</button>
          <a className="button quiet" href="#kamera" onClick={() => onNavigate("kamera")}><Camera size={17} /> Lihat kamera</a>
        </div>
      </div>
      <CatGreeting />
    </section>
  );
}

function Metric({ id, icon, label, value, unit, detail, tone, progress, delay, oled = false, actions }: {
  id?: string; icon: ReactNode; label: string; value: string; unit?: string; detail: ReactNode;
  tone: string; progress?: number; delay: number; oled?: boolean; actions?: ReactNode;
}) {
  return (
    <Card id={id} className={"metric tone-" + tone} delay={delay}>
      <div className="metric-top"><span className="metric-icon">{icon}</span><span>{label}</span></div>
      <div className={oled ? "metric-value oled-readout" : "metric-value"}>{value}{unit && <small>{unit}</small>}</div>
      {progress !== undefined && <div className="meter" role="meter" aria-label={label}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
        <span style={{ width: progress + "%" }} />
      </div>}
      <div className="metric-detail">{detail}</div>
      {actions}
    </Card>
  );
}

function pumpStatus({ canControl, online, control, pending, tankReady }: {
  canControl: boolean; online: boolean; control?: PumpControl; pending: boolean; tankReady: boolean;
}) {
  if (!canControl) return "Masuk untuk mengendalikan pompa.";
  if (!online) return "Tunggu ESP32 terhubung.";
  if (!control) return "Upload sketch pompa ke ESP32 untuk membuka kontrol.";
  if (pending) return "Menunggu konfirmasi ESP32.";
  if (control.fault) return pumpFaultMessages[control.fault];
  if (!tankReady) return "Kalibrasikan tangki dan pastikan level minimal 20%.";
  if (control.mode === "auto") return "Mode isi otomatis aktif.";
  return control.autoAvailable ? "Isi manual hingga 3 detik." : "Isi manual hingga 3 detik. Pasang pelampung untuk isi otomatis.";
}

export function TelemetryCards({ telemetry, demo, online, canControl, busy, pumpPending, onPump }: {
  telemetry: Telemetry | null; demo: boolean; online: boolean; canControl: boolean; busy: boolean;
  pumpPending: boolean; onPump: (command: PumpCommand) => void;
}) {
  const tankLevel = telemetry?.waterLevel ?? null;
  const foodScale = telemetry?.feedControl?.scale;
  const foodWeight = !foodScale || foodScale === "ready" ? telemetry?.foodG : undefined;
  const foodScaleDetails = {
    ready: "Berat pakan di mangkuk",
    offline: "Menunggu HX711 pakan",
    uncalibrated: "Kalibrasi timbangan pakan",
    range: "Periksa beban mangkuk pakan",
  };
  const tankLow = tankLevel !== null && tankLevel < WATER_ALERT_LEVEL;
  const waterVolume = telemetry?.waterMl ?? null;
  const distance = telemetry?.waterDistanceCm;
  const waterScale = telemetry?.waterScale;
  const waterReading = waterVolume ?? (waterScale ? null : distance ?? null);
  const scaleDetails = {
    ready: "Air di mangkuk · HX711",
    offline: "Menunggu HX711 air",
    uncalibrated: "Kalibrasi timbangan air",
    range: "Periksa beban mangkuk air",
  };
  const pumpOn = telemetry?.pumpOn ?? false;
  const pumpControl: PumpControl | undefined = telemetry?.pumpControl ??
    (demo ? { mode: pumpOn ? "auto" : "off", autoAvailable: true } : undefined);
  const tankReady = tankLevel !== null && !tankLow;
  const canSendPump = canControl && online && Boolean(pumpControl) && !busy;
  const canStartPump = canSendPump && !pumpOn && !pumpPending;
  const autoActive = pumpControl?.mode === "auto";

  return (
    <section className="section-block" aria-labelledby="telemetry-title">
      <div className="section-header">
        <Heading id="telemetry-title" lines={["Telemetri perangkat"]} />
        <span className="data-source">{demo || online ? <Wifi size={15} /> : <WifiOff size={15} />}
          {demo ? "Data simulasi" : telemetry ? "Diperbarui " + formatTime(telemetry.observedAt) + " WIB" : "Menunggu telemetri"}
        </span>
      </div>
      <div className="metrics-grid">
        <Metric icon={<Soup size={21} />} label="OLED Pakan" value={foodWeight === undefined ? "—" : formatNumber(foodWeight)}
          unit={foodWeight === undefined ? undefined : "g"} detail={foodScale ? foodScaleDetails[foodScale] : "Berat pakan di mangkuk"}
          tone="violet" delay={0} oled />
        <Metric icon={<Droplet size={21} />} label="OLED Air" value={waterReading === null ? "—" : formatNumber(waterReading)}
          unit={waterReading === null ? undefined : waterVolume === null ? "cm" : "mL"}
          detail={waterScale ? scaleDetails[waterScale] : waterReading === null ? "Menunggu pembacaan air"
            : waterVolume === null ? "Jarak ke permukaan air" : "Volume air di wadah"}
          tone="blue" delay={0.045} oled />
        <Metric icon={<Droplet size={21} />} label="Tangki air" value={tankLevel === null ? "—" : formatNumber(tankLevel)}
          unit={tankLevel === null ? undefined : "%"} detail={tankLow ? "Tangki perlu diisi ulang"
            : distance === undefined ? "Level tangki" : "Jarak sensor " + formatNumber(distance) + " cm"}
          progress={tankLevel ?? undefined} tone={tankLow ? "amber" : "blue"} delay={0.09} />
        <Metric id="pompa-air" icon={<Waves size={21} />} label="Pompa air" value={telemetry && online ? pumpOn ? "Aktif" : "Berhenti" : "—"}
          detail={<span id="pump-status" role="status">{pumpStatus({ canControl, online, control: pumpControl, pending: pumpPending, tankReady })}</span>}
          tone={pumpControl?.fault ? "amber" : "mint"} delay={0.135}
          actions={<div className="pump-actions" role="group" aria-label="Kontrol pompa air" aria-describedby="pump-status">
            <button type="button" className="button primary compact" disabled={!canStartPump || !tankReady}
              onClick={() => onPump({ kind: "pump", enabled: true })}>Isi manual</button>
            <button type="button" className="button subtle compact" aria-pressed={autoActive}
              disabled={!canStartPump || !pumpControl?.autoAvailable || autoActive}
              onClick={() => onPump({ kind: "pump_auto" })}>Otomatis</button>
            <button type="button" className="button quiet compact" disabled={!canSendPump || (!pumpOn && !autoActive)}
              onClick={() => onPump({ kind: "pump", enabled: false })}>Hentikan</button>
          </div>} />
      </div>
    </section>
  );
}
