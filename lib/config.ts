import { DEFAULT_DEVICE } from "./model";

export type LiveConfig = { deviceId: string; databaseUrl: string; accessKey: string; deviceToken: string };

export function dashboardMode() {
  return process.env.VERCEL_ENV === "production" || process.env.IOT_MODE === "live" ? "live" : "demo";
}

export function configuredDeviceId() {
  return process.env.DEVICE_ID || DEFAULT_DEVICE;
}

export function liveConfig(): LiveConfig | null {
  if (dashboardMode() !== "live") return null;

  const deviceId = configuredDeviceId();
  const databaseUrl = process.env.DATABASE_URL;
  const accessKey = process.env.DASHBOARD_ACCESS_KEY;
  const deviceToken = process.env.DEVICE_TOKEN;

  if (
    !/^[a-zA-Z0-9_-]{1,40}$/.test(deviceId) ||
    !databaseUrl ||
    !accessKey || accessKey.length < 24 ||
    !deviceToken || deviceToken.length < 24 ||
    accessKey === deviceToken
  ) return null;

  return { deviceId, databaseUrl, accessKey, deviceToken };
}
