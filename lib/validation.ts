import { z } from "zod";
import { MAX_MEAL_G } from "./meals";
import { CALIBRATION_MAX_G, calibrationPoints, PORTION_MAX, PORTION_MIN } from "./model";

const observedAt = z.iso.datetime({ offset: true }).refine(
  (value) => Date.parse(value) <= Date.now() + 30_000,
  "observedAt cannot be more than 30 seconds in the future",
);
const grams = z.number().int().min(PORTION_MIN).max(PORTION_MAX);
const foodG = z.number().min(0).max(5000);
const waterMl = z.number().min(0).max(10_000);
const lampState = z.enum(["off", "active", "fault"]);
const scaleStatus = z.enum(["ready", "offline", "uncalibrated", "range"]);
const imageSize = 192 * 1024;

export const telemetrySchema = z.strictObject({
  observedAt,
  foodG,
  waterMl: waterMl.nullable(),
  waterLevel: z.number().min(0).max(100).nullable(),
  waterDistanceCm: z.number().min(2).max(430).nullish().transform((value) => value ?? undefined),
  pumpOn: z.boolean(),
  pumpControl: z.strictObject({
    mode: z.enum(["off", "manual", "auto"]),
    autoAvailable: z.boolean(),
    fault: z.enum(["tank", "timeout"]).optional(),
  }).optional(),
  calibration: z.strictObject({ foodZero: z.boolean(), waterZero: z.boolean(), tankEmpty: z.boolean() }).optional(),
  // Accept legacy telemetry without requiring obsolete hardware.
  uvFood: lampState.optional(),
  uvWater: lampState.optional(),
  waterScale: scaleStatus.optional(),
  lidClosed: z.boolean().optional(),
  auger: z.enum(["idle", "feeding", "reversing", "jammed"]),
  feedControl: z.strictObject({
    armed: z.boolean(),
    scale: scaleStatus,
    fault: z.enum(["disarmed", "scale", "bowl_moved", "no_flow", "limit"]).optional(),
  }).optional(),
  rssi: z.number().int().min(-120).max(0).optional(),
}).refine((sample) => sample.waterScale === undefined ||
  (sample.waterScale === "ready") === (sample.waterMl !== null), {
  path: ["waterMl"], message: "Water volume must match scale readiness.",
});

export const scheduleSchema = z.strictObject({
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  label: z.string().trim().min(1).max(40),
  grams,
  enabled: z.boolean(),
});

export const idSchema = z.uuid();

export const mealSchema = z.strictObject({
  id: idSchema,
  portionG: z.number().min(0.1).max(MAX_MEAL_G),
  leftoverG: z.number().min(0).max(MAX_MEAL_G),
  catSeen: z.boolean(),
}).refine((meal) => meal.leftoverG <= meal.portionG, {
  path: ["leftoverG"], message: "Sisa pakan maksimal sama dengan porsi.",
});

export const commandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ id: idSchema, kind: z.literal("feed"), grams }),
  z.strictObject({ id: idSchema, kind: z.literal("pump"), enabled: z.boolean() }),
  z.strictObject({ id: idSchema, kind: z.literal("pump_auto") }),
  z.strictObject({
    id: idSchema, kind: z.literal("calibrate"), point: z.enum(calibrationPoints),
    grams: z.number().min(1).max(CALIBRATION_MAX_G).optional(),
  }).refine(({ point, grams }) => point.endsWith("_reference") === (grams !== undefined), {
    path: ["grams"], message: "Isi bobot dalam gram untuk beban acuan.",
  }),
]);

export const acknowledgmentSchema = z.strictObject({
  id: idSchema,
  status: z.enum(["completed", "failed"]),
  dispensedG: foodG.optional(),
});

const snapshot = z.base64().max(imageSize / 3 * 4).transform((value) => Buffer.from(value, "base64")).refine(
  (value) => value.length > 4 &&
    value[0] === 0xff && value[1] === 0xd8 &&
    value[value.length - 2] === 0xff && value[value.length - 1] === 0xd9,
  "Expected a JPEG snapshot",
);

export const eventSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(["cat_detected", "feeding_verified", "consumption", "scheduled_feed", "jam"]),
  observedAt,
  foodG: foodG.optional(),
  waterMl: waterMl.optional(),
  dispensedG: foodG.optional(),
  confidence: z.number().min(0).max(1).optional(),
  snapshotJpeg: snapshot.optional(),
}).superRefine((event, context) => {
  const recordsConsumption = event.kind === "consumption" || event.kind === "feeding_verified";
  const isVision = event.kind === "cat_detected" || event.kind === "feeding_verified";

  if (event.kind === "consumption" && !(event.foodG || event.waterMl)) {
    context.addIssue({ code: "custom", message: "Consumption events must include a measured amount" });
  }
  if (!recordsConsumption && (event.foodG !== undefined || event.waterMl !== undefined)) {
    context.addIssue({ code: "custom", message: "Amounts consumed belong to consumption or feeding_verified events" });
  }
  if (!isVision && (event.snapshotJpeg !== undefined || event.confidence !== undefined)) {
    context.addIssue({ code: "custom", message: "Snapshots and confidence belong to camera events" });
  }
  if (event.kind === "scheduled_feed" && event.dispensedG === undefined) {
    context.addIssue({ code: "custom", message: "Scheduled feed events require dispensedG" });
  }
});
export type DeviceEvent = z.output<typeof eventSchema>;
export type Acknowledgment = z.output<typeof acknowledgmentSchema>;
