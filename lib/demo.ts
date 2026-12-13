import { DEFAULT_DEVICE, recentDays, type DashboardData } from "./model";

export function emptyDashboard(deviceId = DEFAULT_DEVICE): DashboardData {
  return {
    deviceId,
    mode: "live",
    telemetry: null,
    schedules: [],
    activities: [],
    snapshots: [],
    trend: [],
  };
}

export function demoDashboard(now: Date): DashboardData {
  const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const snapshot = {
    id: "demo-snapshot",
    kind: "feeding_verified" as const,
    at: at(28),
    foodG: 18,
    confidence: 0.98,
    snapshot: "/images/camera.webp",
  };
  const food = [35, 44, 41, 48, 36, 42, 38, 33, 43, 37, 49, 40, 51, 42];
  const water = [111, 120, 106, 136, 125, 123, 144, 112, 126, 138, 116, 135, 147, 118];

  return {
    ...emptyDashboard(),
    mode: "demo",
    telemetry: {
      observedAt: now.toISOString(),
      foodG: 74,
      waterMl: 245,
      waterLevel: 68,
      pumpOn: true,
      pumpControl: { mode: "auto", autoAvailable: true },
      waterScale: "ready",
      waterDistanceCm: 8.2,
      lidClosed: true,
      auger: "idle",
      rssi: -54,
    },
    schedules: [
      { id: "morning", time: "07:00", label: "Pakan pagi", grams: 30, enabled: true },
      { id: "afternoon", time: "13:00", label: "Pakan siang", grams: 25, enabled: true },
      { id: "evening", time: "19:00", label: "Pakan malam", grams: 30, enabled: true },
    ],
    activities: [
      snapshot,
      { id: "demo-scheduled", kind: "scheduled_feed", at: at(112), dispensedG: 30 },
      { id: "demo-drink", kind: "consumption", at: at(147), waterMl: 42 },
      { id: "demo-cat", kind: "cat_detected", at: at(190), confidence: 0.95 },
    ],
    snapshots: [snapshot],
    trend: recentDays(now).map((day, index) => ({ day, foodG: food[index], waterMl: water[index] })),
  };
}
