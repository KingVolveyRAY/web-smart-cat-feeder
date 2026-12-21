import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { ApiError } from "./http";
import { MEAL_HISTORY_LIMIT, type Meal, type MealInput } from "./meals";
import {
  recentDays, TIME_ZONE, TELEMETRY_MAX_AGE,
  type Activity, type DashboardData, type DeviceCommand, type Schedule, type ScheduleInput, type Telemetry,
} from "./model";
import type { Acknowledgment, DeviceEvent } from "./validation";
import type { LiveConfig } from "./config";

type EventRow = {
  id: string;
  kind: DeviceEvent["kind"];
  at: Date;
  food_g: number | null;
  water_ml: number | null;
  dispensed_g: number | null;
  confidence: number | null;
  has_snapshot: boolean;
};

type CommandRow = {
  id: string;
  payload: DeviceCommand;
  at: Date;
  status: Activity["status"];
  dispensed_g: number | null;
};

let pool: Pool | undefined;

function database(config: LiveConfig) {
  if (!pool) {
    pool = new Pool({
      connectionString: config.databaseUrl, enableChannelBinding: true, max: 3, connectionTimeoutMillis: 5000,
    });
    pool.on("error", (error) => console.error("PawSense PG idle:", (error as { code?: string }).code ?? error.name));
  }
  return pool;
}

const eventColumns = "id, kind, observed_at AS at, food_g, water_ml, dispensed_g, confidence, snapshot IS NOT NULL AS has_snapshot";
const scheduleColumns = "id, time_of_day AS time, label, grams, enabled";
const mealColumns = 'id, recorded_at AS at, portion_g AS "portionG", leftover_g AS "leftoverG", cat_seen AS "catSeen"';

type MealRow = MealInput & { at: Date };

function mealFromRow(row: MealRow): Meal {
  return { ...row, at: row.at.toISOString() };
}

export async function getMeals(config: LiveConfig) {
  const { rows } = await database(config).query<MealRow>(
    "SELECT " + mealColumns + " FROM pawsense_meals WHERE device_id=$1 ORDER BY recorded_at DESC, id DESC LIMIT $2",
    [config.deviceId, MEAL_HISTORY_LIMIT],
  );
  return rows.map(mealFromRow);
}

export async function saveMeal(config: LiveConfig, meal: MealInput) {
  const { rows } = await database(config).query<MealRow>(
    `INSERT INTO pawsense_meals (device_id, id, portion_g, leftover_g, cat_seen)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (device_id, id) DO UPDATE SET id=EXCLUDED.id
     WHERE (pawsense_meals.portion_g, pawsense_meals.leftover_g, pawsense_meals.cat_seen) =
           (EXCLUDED.portion_g, EXCLUDED.leftover_g, EXCLUDED.cat_seen)
     RETURNING ${mealColumns}`,
    [config.deviceId, meal.id, meal.portionG, meal.leftoverG, meal.catSeen],
  );
  if (!rows[0]) throw new ApiError(409, "Sesi makan sudah tersimpan dengan data berbeda.");
  return mealFromRow(rows[0]);
}

function eventActivity(row: EventRow): Activity {
  return {
    id: row.id, kind: row.kind, at: row.at.toISOString(),
    foodG: row.food_g ?? undefined, waterMl: row.water_ml ?? undefined,
    dispensedG: row.dispensed_g ?? undefined, confidence: row.confidence ?? undefined,
    snapshot: row.has_snapshot ? "/api/dashboard/snapshots/" + row.id : undefined,
  };
}

export async function getSchedules(config: LiveConfig) {
  const { rows } = await database(config).query<Schedule>(
    "SELECT " + scheduleColumns + " FROM pawsense_schedules WHERE device_id = $1 ORDER BY time_of_day",
    [config.deviceId],
  );
  return rows;
}

export async function getDashboard(config: LiveConfig): Promise<DashboardData> {
  const db = database(config);
  const device = [config.deviceId];
  const days = recentDays(new Date());

  const [telemetry, schedules, events, snapshots, commands, trend] = await Promise.all([
    db.query<{ data: Telemetry }>("SELECT data FROM pawsense_telemetry WHERE device_id=$1", device),
    getSchedules(config),
    db.query<EventRow>("SELECT " + eventColumns +
      " FROM pawsense_events WHERE device_id=$1 ORDER BY observed_at DESC LIMIT 30", device),
    db.query<EventRow>("SELECT " + eventColumns +
      " FROM pawsense_events WHERE device_id=$1 AND snapshot IS NOT NULL ORDER BY observed_at DESC LIMIT 16", device),
    db.query<CommandRow>(
      `SELECT id, payload, created_at AS at, dispensed_g,
        CASE WHEN status IN ('queued','sent') AND expires_at <= now() THEN 'expired' ELSE status END AS status
       FROM pawsense_commands WHERE device_id=$1 ORDER BY created_at DESC LIMIT 30`, device,
    ),
    db.query<{ day: string; foodG: number | null; waterMl: number | null }>(
      `SELECT (observed_at AT TIME ZONE $3)::date::text AS day,
         sum(food_g) AS "foodG", sum(water_ml) AS "waterMl"
       FROM pawsense_events
       WHERE device_id=$1 AND observed_at >= ($2::date::timestamp AT TIME ZONE $3)
         AND kind IN ('consumption','feeding_verified')
       GROUP BY (observed_at AT TIME ZONE $3)::date`,
      [config.deviceId, days[0], TIME_ZONE],
    ),
  ]);

  const commandActivities: Activity[] = commands.rows.map((row) => ({
    id: row.id,
    ...row.payload,
    at: row.at.toISOString(),
    status: row.status,
    dispensedG: row.dispensed_g ?? undefined,
  }));
  const daily = new Map(trend.rows.map((row) => [row.day, row]));
  return {
    deviceId: config.deviceId, mode: "live", telemetry: telemetry.rows[0]?.data ?? null, schedules,
    activities: [...events.rows.map(eventActivity), ...commandActivities]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 40),
    snapshots: snapshots.rows.map(eventActivity),
    trend: days.map((day) => daily.get(day) ?? { day, foodG: null, waterMl: null }),
  };
}

export async function saveSchedule(config: LiveConfig, schedule: ScheduleInput, id?: string) {
  const values = [config.deviceId, id ?? randomUUID(), schedule.time, schedule.label, schedule.grams, schedule.enabled];
  const { rows } = await database(config).query<Schedule>(id
    ? `UPDATE pawsense_schedules SET time_of_day=$3, label=$4, grams=$5, enabled=$6
       WHERE device_id=$1 AND id=$2 RETURNING ${scheduleColumns}`
    : `INSERT INTO pawsense_schedules (device_id, id, time_of_day, label, grams, enabled)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${scheduleColumns}`, values);
  if (!rows[0]) throw new ApiError(404, "Jadwal tidak ditemukan.");
  return rows[0];
}

export async function removeSchedule(config: LiveConfig, id: string) {
  const { rowCount } = await database(config).query(
    "DELETE FROM pawsense_schedules WHERE device_id=$1 AND id=$2", [config.deviceId, id],
  );
  if (!rowCount) throw new ApiError(404, "Jadwal tidak ditemukan.");
}

export async function getSnapshot(config: LiveConfig, id: string) {
  const { rows } = await database(config).query<{ snapshot: Buffer }>(
    "SELECT snapshot FROM pawsense_events WHERE device_id=$1 AND id=$2 AND snapshot IS NOT NULL",
    [config.deviceId, id],
  );
  if (!rows[0]) throw new ApiError(404, "Snapshot tidak ditemukan.");
  return rows[0].snapshot;
}

export async function updateTelemetry(config: LiveConfig, telemetry: Telemetry) {
  const { rowCount } = await database(config).query(
    `INSERT INTO pawsense_telemetry (device_id,observed_at,data) VALUES ($1,$2,$3)
     ON CONFLICT (device_id) DO UPDATE SET observed_at=EXCLUDED.observed_at, data=EXCLUDED.data
     WHERE EXCLUDED.observed_at > pawsense_telemetry.observed_at`,
    [config.deviceId, telemetry.observedAt, telemetry],
  );
  return { accepted: rowCount === 1 };
}

export async function saveEvent(config: LiveConfig, event: DeviceEvent) {
  const { rowCount } = await database(config).query(
    `INSERT INTO pawsense_events (device_id,id,kind,observed_at,food_g,water_ml,dispensed_g,confidence,snapshot)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (device_id,id) DO NOTHING`,
    [
      config.deviceId, event.id, event.kind, event.observedAt, event.foodG, event.waterMl,
      event.dispensedG, event.confidence, event.snapshotJpeg,
    ],
  );
  return { accepted: rowCount === 1 };
}

async function issueCommand(client: PoolClient, config: LiveConfig, id: string, command: DeviceCommand) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [config.deviceId]);
  const existing = await client.query<{ device_id: string; matches: boolean }>(
    "SELECT device_id, payload = $2::jsonb AS matches FROM pawsense_commands WHERE id=$1", [id, command],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].device_id === config.deviceId && existing.rows[0].matches) return;
    throw new ApiError(409, "ID sudah dipakai untuk perintah berbeda.");
  }

  const stopPump = command.kind === "pump" && !command.enabled;
  if (stopPump) {
    // Expire outstanding activations and allow an acknowledgment for any already sent.
    await client.query(
      `UPDATE pawsense_commands SET expires_at=now(), status=CASE WHEN status='queued' THEN 'failed' ELSE status END
       WHERE device_id=$1 AND status IN ('queued','sent') AND expires_at > now()
       AND (payload @> '{"kind":"pump","enabled":true}' OR payload ->> 'kind'='pump_auto')`,
      [config.deviceId],
    );
  }
  const result = await client.query(
    `INSERT INTO pawsense_commands (id,device_id,payload,expires_at)
     SELECT $1,$2,$3::jsonb,now() + CASE WHEN $3::jsonb ->> 'kind'='calibrate'
       THEN interval '30 seconds' ELSE interval '2 minutes' END
     WHERE EXISTS (
       SELECT 1 FROM pawsense_telemetry t WHERE t.device_id=$2
       AND t.observed_at > now() - $4::integer * interval '1 millisecond'
       AND ($3::jsonb ->> 'kind' <> 'feed' OR (
         t.data ->> 'auger' = 'idle' AND t.data #>> '{feedControl,armed}' = 'true'
         AND t.data #>> '{feedControl,scale}' = 'ready'
       ))
       AND ($3::jsonb ->> 'kind' <> 'pump_auto' OR t.data #>> '{pumpControl,autoAvailable}' = 'true')
       AND ($3::jsonb ->> 'kind' <> 'calibrate' OR (
         t.data ? 'calibration' AND t.data ->> 'auger'='idle' AND t.data ->> 'pumpOn'='false'
         AND t.data #>> '{pumpControl,mode}'='off'
       ))
     ) AND NOT EXISTS (
       SELECT 1 FROM pawsense_commands WHERE device_id=$2
       AND status IN ('queued','sent') AND expires_at > now()
       AND (NOT $5::boolean OR payload @> '{"kind":"pump","enabled":false}')
     )`,
    [id, config.deviceId, command, TELEMETRY_MAX_AGE, stopPump],
  );
  if (result.rowCount) return;
  if (command.kind === "feed") {
    throw new ApiError(409, "Pemberian pakan menunggu ESP32 Live yang siap, timbangan terkalibrasi, dan antrean kosong.");
  }
  if (command.kind === "calibrate") {
    throw new ApiError(409, "Kalibrasi memerlukan firmware terbaru, perangkat siap, dan antrean kosong.");
  }
  throw new ApiError(409, "Perangkat offline, motor belum siap, atau masih ada perintah dalam antrean.");
}

export async function enqueueCommand(config: LiveConfig, id: string, command: DeviceCommand) {
  const client = await database(config).connect();
  try {
    await client.query("BEGIN");
    await issueCommand(client, config, id, command);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return { id };
}

export async function claimCommands(config: LiveConfig, canCalibrate = false) {
  const { rows } = await database(config).query<{ id: string; payload: DeviceCommand; expires_at: Date }>(
    `WITH next_command AS (
       SELECT id FROM pawsense_commands
       WHERE device_id=$1 AND expires_at > now()
       AND (status='queued' OR (status='sent' AND lease_until <= now()))
       AND ($2::boolean OR payload ->> 'kind'<>'calibrate')
       ORDER BY (payload @> '{"kind":"pump","enabled":false}') DESC, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE pawsense_commands c SET status='sent', lease_until=now() + interval '15 seconds',
       expires_at=CASE WHEN c.status='queued' AND c.payload ->> 'kind'='feed'
         THEN now() + interval '3 minutes' ELSE c.expires_at END
     FROM next_command n WHERE c.id=n.id RETURNING c.id, c.payload, c.expires_at`,
    [config.deviceId, canCalibrate],
  );
  return rows.map((row) => ({ id: row.id, ...row.payload, expiresAt: row.expires_at.toISOString() }));
}

export async function acknowledgeCommand(config: LiveConfig, ack: Acknowledgment) {
  const db = database(config);
  const { rowCount } = await db.query(
    `UPDATE pawsense_commands SET status=$3, dispensed_g=$4
     WHERE device_id=$1 AND id=$2 AND status='sent'
       AND ($4::double precision IS NULL OR payload ->> 'kind'='feed')
       AND ($3 <> 'completed' OR payload ->> 'kind' <> 'feed' OR $4 IS NOT NULL)`,
    [config.deviceId, ack.id, ack.status, ack.dispensedG],
  );
  if (rowCount) return { accepted: true };

  const already = await db.query(
    `SELECT 1 FROM pawsense_commands WHERE device_id=$1 AND id=$2 AND status=$3
       AND dispensed_g IS NOT DISTINCT FROM $4::double precision`,
    [config.deviceId, ack.id, ack.status, ack.dispensedG],
  );
  if (!already.rowCount) throw new ApiError(409, "Konfirmasi perintah tidak cocok.");
  return { accepted: false };
}
