import { type NextRequest } from "next/server";
import { z } from "zod";
import { liveConfig } from "@/lib/config";
import {
  ApiError, equalSecret, hasSession, json, parseJson, requireSameOrigin, respond, sessionResponse,
} from "@/lib/http";
import { enqueueCommand, getDashboard, getMeals, getSnapshot, removeSchedule, saveMeal, saveSchedule } from "@/lib/store";
import { commandSchema, idSchema, mealSchema, scheduleSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ action?: string[] }> };

function handle(request: NextRequest, context: Context) {
  return respond(async () => {
    const config = liveConfig();
    if (!config) throw new ApiError(503, "Mode perangkat belum dikonfigurasi.");
    const { action = [] } = await context.params;
    const [resource, identifier] = action;
    const method = request.method;

    if (method !== "GET") requireSameOrigin(request);
    if (resource === "session" && action.length === 1) {
      if (method === "DELETE") return sessionResponse(request);
      if (method === "POST") {
        const { key } = await parseJson(request, z.strictObject({ key: z.string().max(256) }));
        if (!equalSecret(key, config.accessKey)) throw new ApiError(401, "Kunci akses salah.");
        return sessionResponse(request, config.accessKey);
      }
    }
    if (!hasSession(request, config.accessKey)) throw new ApiError(401, "Masuk untuk mengakses perangkat.");

    if (!action.length && method === "GET") return json(await getDashboard(config));
    if (resource === "meals" && action.length === 1) {
      if (method === "GET") return json(await getMeals(config));
      if (method === "POST") return json(await saveMeal(config, await parseJson(request, mealSchema)), 201);
    }
    if (resource === "schedules") {
      if (action.length === 1 && method === "POST") {
        return json(await saveSchedule(config, await parseJson(request, scheduleSchema)), 201);
      }
      if (action.length === 2 && idSchema.safeParse(identifier).success) {
        if (method === "PUT") {
          return json(await saveSchedule(config, await parseJson(request, scheduleSchema), identifier));
        }
        if (method === "DELETE") {
          await removeSchedule(config, identifier);
          return json({ ok: true });
        }
      }
    }
    if (resource === "commands" && action.length === 1 && method === "POST") {
      const { id, ...command } = await parseJson(request, commandSchema);
      return json(await enqueueCommand(config, id, command), 202);
    }
    if (resource === "snapshots" && action.length === 2 && idSchema.safeParse(identifier).success && method === "GET") {
      const image = await getSnapshot(config, identifier);
      return new Response(new Uint8Array(image), {
        headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
      });
    }
    throw new ApiError(404, "Rute tidak ditemukan.");
  });
}

export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
