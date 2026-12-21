"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Info, LockKeyhole, TriangleAlert, X } from "lucide-react";
import { webApi } from "@/lib/dashboard-client";
import { emptyDashboard } from "@/lib/demo";
import type { MealDraft } from "@/lib/meals";
import {
  deviceIsOnline, feedUnavailable, PORTION_MAX, PORTION_MIN, type Activity, type DashboardData, type DeviceCommand,
  type PumpCommand, type Schedule, type ScheduleInput,
} from "@/lib/model";
import { AppetitePanel } from "./appetite";
import { Analytics, CameraPanel } from "./insights";
import { DevicePanel, HistoryPanel, Schedules } from "./management";
import { Hero, Sidebar, TelemetryCards, Topbar, makeAlerts } from "./overview";
import { CalibrationDialog, DeleteDialog, FeedDialog, GalleryDialog, HelpDialog, LoginDialog, PumpDialog, ScheduleDialog, type Modal } from "./dialogs";
import { ScrollMotion } from "./primitives";

const demoKey = "pawsense/demo/v1";

function readDemo(initial: DashboardData): DashboardData {
  try {
    const saved = JSON.parse(localStorage.getItem(demoKey) ?? "null") as DashboardData | null;
    if (!saved || !saved.telemetry || !Array.isArray(saved.schedules) || !Array.isArray(saved.activities)) return initial;
    const commands = saved.activities.filter(({ kind }) => kind === "feed" || kind === "pump" || kind === "pump_auto");
    return {
      ...initial,
      schedules: saved.schedules,
      telemetry: { ...saved.telemetry, observedAt: initial.telemetry!.observedAt },
      activities: [...commands, ...initial.activities].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 40),
    };
  } catch {
    return initial;
  }
}

async function apiAction(path: string, method: string, data?: unknown) {
  const response = await webApi(path, method, data);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error ?? "Permintaan gagal. Coba lagi.");
  }
}

type Notice = { text: string; error?: boolean };

export function Dashboard({ initial, renderedAt }: { initial: DashboardData; renderedAt: string }) {
  const demo = initial.mode === "demo";
  const [data, setData] = useState(initial);
  const [now, setNow] = useState(() => new Date(renderedAt));
  const [current, setCurrent] = useState("ringkasan");
  const [modal, setModal] = useState<Modal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [mealDraft, setMealDraft] = useState<MealDraft | null>(null);
  const actionPending = useRef(false);
  const commandAttempt = useRef<{ payload: string; id: string } | null>(null);
  const refreshVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    try {
      const response = await webApi();
      const payload = await response.json();
      if (version !== refreshVersion.current) return;
      if (response.status === 401) {
        setAuthorized(false);
        setMealDraft(null);
        setData(emptyDashboard(initial.deviceId));
        setLoadError("");
      } else if (!response.ok) {
        setLoadError(payload.error ?? "Dashboard gagal memuat data.");
      } else {
        setAuthorized(true);
        setData(payload as DashboardData);
        setLoadError("");
      }
    } catch {
      if (version === refreshVersion.current) setLoadError("Koneksi ke server terputus. Mencoba lagi…");
    }
  }, [initial.deviceId]);

  useEffect(() => {
    const updateTime = () => setNow(new Date());
    const enableNavigation = () => {
      const id = location.hash.slice(1);
      if (["ringkasan", "jadwal", "riwayat", "kamera", "nafsu-makan", "perangkat"].includes(id)) setCurrent(id);
    };
    updateTime();
    enableNavigation();
    window.addEventListener("hashchange", enableNavigation);
    if (demo) setData(readDemo(initial));
    const timer = setInterval(updateTime, 5000);
    return () => { window.removeEventListener("hashchange", enableNavigation); clearInterval(timer); };
  }, [demo, initial]);

  useEffect(() => {
    if (demo) return;
    let stopped = false;
    let timer: number;
    async function poll() {
      if (!document.hidden && !actionPending.current) await refresh();
      if (!stopped) timer = window.setTimeout(poll, 3500);
    }
    void poll();
    return () => { stopped = true; ++refreshVersion.current; clearTimeout(timer); };
  }, [demo, refresh]);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(null), 4200);
    return () => clearTimeout(timeout);
  }, [notice]);

  const online = demo || deviceIsOnline(data.telemetry, now);
  const feedBlock = demo ? "" : feedUnavailable(data.telemetry, online);
  const canRecordMeal = demo || authorized;
  const legacyPump = !demo && data.telemetry !== null && !data.telemetry.pumpControl;
  const pendingPump = data.activities.find(({ kind, status }) =>
    (kind === "pump" || kind === "pump_auto") && (status === "queued" || status === "sent"));
  const pumpStopping = pendingPump?.kind === "pump" && pendingPump.enabled === false;
  const markCatSeen = useCallback(() => {
    setMealDraft((draft) => draft && !draft.catSeen ? { ...draft, catSeen: true } : draft);
  }, []);
  const alerts = makeAlerts(data, online, authorized);
  const open = (next: Modal) => {
    commandAttempt.current = null;
    setError("");
    setModal(next);
  };
  const requireSession = (next: Modal) => open(!demo && !authorized ? { kind: "login" } : next);
  const close = () => { if (!actionPending.current) setModal(null); };

  function saveDemo(next: DashboardData) {
    setData(next);
    try { localStorage.setItem(demoKey, JSON.stringify(next)); } catch { /* The current browser session still works. */ }
  }

  async function run(action: () => void | Promise<void>, success: string, dialog: "close" | "keep" | "none" = "close") {
    if (actionPending.current) return;
    setBusy(true);
    setError("");
    actionPending.current = true;
    try {
      await action();
      if (!demo) await refresh();
      if (dialog === "close") setModal(null);
      setNotice({ text: success });
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "Permintaan gagal. Coba lagi.";
      if (dialog !== "none") setError(text);
      else setNotice({ text, error: true });
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }

  async function sendCommand(command: DeviceCommand) {
    if (command.kind === "feed" && (!Number.isInteger(command.grams) || command.grams < PORTION_MIN || command.grams > PORTION_MAX)) {
      throw new Error("Porsi harus antara 10 dan 100 gram.");
    }
    if (!demo) {
      if (command.kind === "feed" && feedBlock) throw new Error(feedBlock);
      const payload = JSON.stringify(command);
      if (commandAttempt.current?.payload !== payload) commandAttempt.current = { payload, id: crypto.randomUUID() };
      await apiAction("/commands", "POST", { id: commandAttempt.current.id, ...command });
      commandAttempt.current = null;
      return;
    }
    if (command.kind === "calibrate") throw new Error("Kalibrasi tersedia pada perangkat Live.");
    const telemetry = data.telemetry!;
    const at = new Date().toISOString();
    const activity: Activity = {
      id: crypto.randomUUID(), ...command, at, status: "completed",
      dispensedG: command.kind === "feed" ? command.grams : undefined,
    };
    saveDemo({
      ...data,
      telemetry: command.kind === "feed" ? { ...telemetry, foodG: telemetry.foodG + command.grams, observedAt: at } :
        { ...telemetry, pumpOn: command.kind === "pump_auto", observedAt: at,
          pumpControl: { mode: command.kind === "pump_auto" ? "auto" : "off", autoAvailable: true } },
      activities: [activity, ...data.activities].slice(0, 40),
    });
  }

  async function updateSchedule(schedule: ScheduleInput, id?: string) {
    if (!schedule.label) throw new Error("Isi nama jadwal.");
    if (!demo) {
      await apiAction(id ? "/schedules/" + id : "/schedules", id ? "PUT" : "POST", schedule);
      return;
    }
    if (data.schedules.some((item) => item.id !== id && item.time === schedule.time)) {
      throw new Error("Sudah ada jadwal di jam tersebut.");
    }
    const schedules = [...data.schedules.filter((item) => item.id !== id), { ...schedule, id: id ?? crypto.randomUUID() }]
      .sort((a, b) => a.time.localeCompare(b.time));
    saveDemo({ ...data, schedules });
  }

  function toggleSchedule(item: Schedule) {
    const { id, ...schedule } = item;
    void run(
      () => updateSchedule({ ...schedule, enabled: !schedule.enabled }, id),
      schedule.enabled ? "Jadwal dijeda." : "Jadwal diaktifkan.",
      "none",
    );
  }

  const session = () => {
    if (!authorized) open({ kind: "login" });
    else void run(() => apiAction("/session", "DELETE"), "Sesi ditutup.", "none");
  };
  const submitPump = (command: PumpCommand, fromDialog = false) => void run(
    () => sendCommand(command), demo ? "Status pompa simulasi diperbarui." : "Perintah pompa masuk antrean.", fromDialog ? "close" : "none",
  );

  return (
    <div className="app-shell">
      <ScrollMotion />
      <Sidebar current={current} data={data} online={online} onNavigate={setCurrent} onHelp={() => open({ kind: "help" })} />
      <div className="app-body">
        <Topbar current={current} demo={demo} online={online} now={now} alerts={alerts} authorized={authorized}
          onNavigate={setCurrent} onSession={session} />
        <main className="dashboard">
          <Hero onFeed={() => requireSession({ kind: "feed" })} onNavigate={setCurrent} />
          {!demo && (!authorized || loadError) && <div className="live-banner">
            <span>{loadError ? <TriangleAlert size={18} /> : <LockKeyhole size={18} />}
              {loadError || "Masuk untuk membuka data dan kontrol perangkat."}</span>
            {!authorized && <button type="button" className="button subtle compact" onClick={() => open({ kind: "login" })}>Masuk</button>}
          </div>}
          <TelemetryCards telemetry={data.telemetry} demo={demo} online={online} canControl={demo || authorized}
            busy={busy} pumpPending={Boolean(pendingPump)} pumpStopping={pumpStopping} onPump={submitPump} />
          <div className="dashboard-grid insights-grid">
            <Analytics trend={data.trend} />
            <CameraPanel snapshots={data.snapshots} demo={demo} canUseWebcam={canRecordMeal} onCatSeen={markCatSeen}
              onOpen={() => open({ kind: "snapshots" })} />
          </div>
          <AppetitePanel key={canRecordMeal ? "meals:" + initial.deviceId : "locked"} deviceId={initial.deviceId}
            demo={demo} canRecord={canRecordMeal} draft={mealDraft} onDraftChange={setMealDraft}
            onLogin={() => open({ kind: "login" })} />
          <div className="dashboard-grid management-grid">
            <Schedules schedules={data.schedules} now={now} busy={busy} onEdit={(item) => requireSession({ kind: "schedule", item })}
              onToggle={toggleSchedule} onDelete={(item) => requireSession({ kind: "delete", item })} />
            <HistoryPanel activities={data.activities} />
          </div>
          <DevicePanel deviceId={data.deviceId} telemetry={data.telemetry} online={online} demo={demo}
            onLegacyPump={legacyPump ? () => requireSession({ kind: "pump" }) : undefined}
            onCalibration={demo ? undefined : () => requireSession({ kind: "calibration" })} onHelp={() => open({ kind: "help" })} />
          <footer className="page-footer"><span>PawSense · Smart Cat Feeder &amp; Waterer</span><span>Asia/Jakarta (WIB)</span></footer>
        </main>
      </div>
      {notice && <div className={notice.error ? "toast toast-error" : "toast"} role={notice.error ? "alert" : "status"}>
        {notice.error ? <Info size={19} /> : <CheckCircle2 size={19} />}<span>{notice.text}</span>
        <button type="button" className="icon-button small" aria-label="Tutup pesan" onClick={() => setNotice(null)}><X size={16} /></button>
      </div>}
      {modal?.kind === "feed" && <FeedDialog demo={demo} blocked={feedBlock} onClose={close} error={error} busy={busy}
        onSubmit={(grams) => void run(() => sendCommand({ kind: "feed", grams }), demo ? "Simulasi pakan selesai." : "Perintah pakan masuk antrean.")} />}
      {modal?.kind === "pump" && legacyPump && <PumpDialog online={online} pumpOn={data.telemetry?.pumpOn ?? false}
        onClose={close} error={error} busy={busy} onSubmit={(command) => submitPump(command, true)} />}
      {modal?.kind === "calibration" && <CalibrationDialog telemetry={data.telemetry} online={online} activities={data.activities}
        onClose={close} error={error} busy={busy}
        onSubmit={(command) => void run(() => sendCommand(command), "Langkah kalibrasi masuk antrean.", "keep")} />}
      {modal?.kind === "schedule" && <ScheduleDialog item={modal.item} onClose={close} error={error} busy={busy}
        onSubmit={(schedule) => void run(() => updateSchedule(schedule, modal.item?.id), "Jadwal disimpan.")} />}
      {modal?.kind === "delete" && <DeleteDialog item={modal.item} onClose={close} error={error} busy={busy}
        onSubmit={() => void run(async () => {
          if (demo) saveDemo({ ...data, schedules: data.schedules.filter((item) => item.id !== modal.item.id) });
          else await apiAction("/schedules/" + modal.item.id, "DELETE");
        }, "Jadwal dihapus.")} />}
      {modal?.kind === "login" && <LoginDialog onClose={close} error={error} busy={busy}
        onSubmit={(key) => void run(() => apiAction("/session", "POST", { key }), "Sesi aktif.")} />}
      {modal?.kind === "snapshots" && <GalleryDialog snapshots={data.snapshots} demo={demo} onClose={close} />}
      {modal?.kind === "help" && <HelpDialog deviceId={data.deviceId} demo={demo} onClose={close} />}
    </div>
  );
}
