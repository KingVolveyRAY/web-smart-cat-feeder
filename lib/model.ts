export const TIME_ZONE = "Asia/Jakarta";
export const PORTION_MIN = 10;
export const PORTION_MAX = 100;
export const CALIBRATION_MAX_G = 5000;
export const DEFAULT_DEVICE = "feeder-01";
export const WATER_ALERT_LEVEL = 20;
export const TELEMETRY_MAX_AGE = 30_000;

export type AugerState = "idle" | "feeding" | "reversing" | "jammed";
export type ScaleStatus = "ready" | "offline" | "uncalibrated" | "range";
export const feedFaultMessages = {
  disarmed: "Motor dihentikan dengan DISARM.",
  scale: "Timbangan pakan tidak stabil atau belum siap.",
  bowl_moved: "Berat mangkuk berubah mendadak. Periksa posisi mangkuk.",
  no_flow: "Pakan tidak bertambah. Periksa isi hopper dan putaran ulir.",
  limit: "Batas putaran atau waktu tercapai sebelum porsi lengkap.",
} as const;
export type FeedControl = {
  armed: boolean;
  scale: ScaleStatus;
  fault?: keyof typeof feedFaultMessages;
};
export type PumpControl = {
  mode: "off" | "manual" | "auto";
  autoAvailable: boolean;
  fault?: "tank" | "timeout";
};

export type CalibrationState = { foodZero: boolean; waterZero: boolean; tankEmpty: boolean };
export const calibrationPoints = ["food_zero", "food_reference", "water_zero", "water_reference", "tank_empty", "tank_full"] as const;
export type CalibrationPoint = typeof calibrationPoints[number];
export const calibrationPointLabels: Record<CalibrationPoint, string> = {
  food_zero: "Titik nol pakan", food_reference: "Beban acuan pakan",
  water_zero: "Titik nol air", water_reference: "Beban acuan air",
  tank_empty: "Jarak tangki kosong", tank_full: "Jarak tangki penuh",
};

export const pumpFaultMessages = {
  tank: "Pompa berhenti. Periksa level tangki dan sensor ultrasonik.",
  timeout: "Batas waktu isi otomatis tercapai. Periksa aliran air dan pelampung.",
} as const;

export type Telemetry = {
  observedAt: string;
  foodG: number;
  waterMl: number | null;
  waterLevel: number | null;
  waterDistanceCm?: number;
  waterScale?: ScaleStatus;
  pumpOn: boolean;
  pumpControl?: PumpControl;
  calibration?: CalibrationState;
  lidClosed?: boolean;
  auger: AugerState;
  feedControl?: FeedControl;
  rssi?: number;
};

export type ScheduleInput = {
  time: string;
  label: string;
  grams: number;
  enabled: boolean;
};

export type Schedule = ScheduleInput & { id: string };

export type PumpCommand = { kind: "pump"; enabled: boolean } | { kind: "pump_auto" };
export type CalibrationCommand = { kind: "calibrate"; point: CalibrationPoint; grams?: number };
export type DeviceCommand = { kind: "feed"; grams: number } | PumpCommand | CalibrationCommand;
export type CommandStatus = "queued" | "sent" | "completed" | "failed" | "expired";
export type DeviceEventKind = "cat_detected" | "feeding_verified" | "consumption" | "scheduled_feed" | "jam";
export type Activity = {
  id: string;
  kind: DeviceEventKind | DeviceCommand["kind"];
  at: string;
  foodG?: number;
  waterMl?: number;
  dispensedG?: number;
  confidence?: number;
  snapshot?: string;
  status?: CommandStatus;
  grams?: number;
  enabled?: boolean;
  point?: CalibrationPoint;
};

export type TrendDay = {
  day: string;
  foodG: number | null;
  waterMl: number | null;
};

export type DashboardData = {
  deviceId: string;
  mode: "demo" | "live";
  telemetry: Telemetry | null;
  schedules: Schedule[];
  activities: Activity[];
  snapshots: Activity[];
  trend: TrendDay[];
};

const dateKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dateFormatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});

const shortDateFormatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
});

export const formatDate = (at: Date | string) => dateFormatter.format(new Date(at));
export const formatShortDate = (at: Date | string) => shortDateFormatter.format(new Date(at));
export const formatTime = (at: Date | string) => timeFormatter.format(new Date(at));
export const dateKey = (at: Date | string) => dateKeyFormatter.format(new Date(at));
export const formatNumber = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 1 });

export function recentDays(now: Date, days = 14) {
  // Jakarta has a fixed UTC+07:00 offset.
  const start = Date.parse(dateKey(now) + "T00:00:00+07:00");
  return Array.from({ length: days }, (_, index) => dateKey(new Date(start - (days - 1 - index) * 86_400_000)));
}

export function deviceIsOnline(telemetry: Telemetry | null, now: Date) {
  return telemetry !== null && now.getTime() - Date.parse(telemetry.observedAt) <= TELEMETRY_MAX_AGE;
}

export function feedUnavailable(telemetry: Telemetry | null, online: boolean) {
  if (!online || !telemetry) return "Tunggu telemetri terbaru dari ESP32.";
  if (!telemetry.feedControl) return "Unggah sketch PawSense Live untuk menakar pakan.";
  if (telemetry.auger !== "idle") return "Tunggu motor kembali siaga.";
  if (telemetry.feedControl.scale !== "ready") {
    return telemetry.feedControl.scale === "uncalibrated" ? "Kalibrasi timbangan pakan di menu Perangkat." :
      "Periksa timbangan pakan dan posisi mangkuk.";
  }
  if (!telemetry.feedControl.armed) return "Motor pakan dijeda. Nyalakan ulang ESP32 dengan sketch PawSense terbaru.";
  return "";
}

export function upcomingSchedule(schedules: Schedule[], now: Date) {
  const enabled = schedules.filter((item) => item.enabled).sort((a, b) => a.time.localeCompare(b.time));
  const today = enabled.find((item) => item.time > formatTime(now));
  if (today) return { schedule: today, day: "Hari ini" };
  return enabled.length ? { schedule: enabled[0], day: "Besok" } : null;
}
