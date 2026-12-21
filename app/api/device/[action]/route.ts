import { liveConfig } from "@/lib/config";
import { ApiError, equalSecret, json, parseJson, respond } from "@/lib/http";
import { TIME_ZONE } from "@/lib/model";
import { acknowledgeCommand, claimCommands, getSchedules, saveEvent, updateTelemetry } from "@/lib/store";
import { acknowledgmentSchema, eventSchema, telemetrySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ action: string }> };

function handle(request: Request, context: Context) {
  return respond(async () => {
    const config = liveConfig();
    if (!config) throw new ApiError(503, "Mode perangkat belum dikonfigurasi.");
    if (!equalSecret(request.headers.get("authorization") ?? "", "Bearer " + config.deviceToken)) {
      throw new ApiError(401, "Device token tidak valid.");
    }
    const { action } = await context.params;
    if (action === "schedules" && request.method === "GET") {
      const schedules = await getSchedules(config);
      // Keep bench firmware from executing short test movements on real schedules.
      const canWeigh = new URL(request.url).searchParams.get("feed") === "weighed";
      return json({ timeZone: TIME_ZONE, schedules: canWeigh ? schedules :
        schedules.map((schedule) => ({ ...schedule, enabled: false })) });
    }
    if (request.method === "POST") {
      switch (action) {
        case "telemetry":
          return json(await updateTelemetry(config, await parseJson(request, telemetrySchema)));
        case "events":
          return json(await saveEvent(config, await parseJson(request, eventSchema, 270_000)));
        case "commands":
          return json({ commands: await claimCommands(config, new URL(request.url).searchParams.get("calibrate") === "1") });
        case "ack":
          return json(await acknowledgeCommand(config, await parseJson(request, acknowledgmentSchema)));
      }
    }
    throw new ApiError(404, "Rute tidak ditemukan.");
  });
}

export { handle as GET, handle as POST };
