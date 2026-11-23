import { Dashboard } from "@/components/dashboard";
import { configuredDeviceId, dashboardMode } from "@/lib/config";
import { demoDashboard, emptyDashboard } from "@/lib/demo";

export const dynamic = "force-dynamic";

export default function Page() {
  const now = new Date();
  const initial = dashboardMode() === "live" ? emptyDashboard(configuredDeviceId()) : demoDashboard(now);
  return <Dashboard initial={initial} renderedAt={now.toISOString()} />;
}
