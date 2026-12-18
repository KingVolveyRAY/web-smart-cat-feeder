import { connect } from "mqtt";

const deviceId = process.env.DEVICE_ID || "feeder-01";
const token = process.env.DEVICE_TOKEN;
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

function readUrl(name, secureProtocols, localProtocols) {
  let url;
  try { url = new URL(process.env[name]); } catch { throw new Error("Set " + name + " to a valid URL."); }
  if (!secureProtocols.includes(url.protocol) && !(localProtocols.includes(url.protocol) && loopback.has(url.hostname))) {
    throw new Error(name + " requires TLS outside localhost.");
  }
  return url;
}

if (!/^[a-zA-Z0-9_-]{1,40}$/.test(deviceId) || !token || token.length < 24) {
  throw new Error("Set a valid DEVICE_ID and DEVICE_TOKEN.");
}

const app = readUrl("DASHBOARD_URL", ["https:"], ["http:"]);
const broker = readUrl("MQTT_URL", ["mqtts:", "wss:"], ["mqtt:", "ws:"]);
const prefix = "pawsense/" + deviceId + "/";
const inboundTopics = new Map([
  [prefix + "telemetry", "telemetry"],
  [prefix + "events", "events"],
  [prefix + "ack", "ack"],
]);

class RequestError extends Error {
  constructor(status, action) {
    super("HTTP " + status + " on " + action);
    this.status = status;
  }
}

async function api(action, method, body) {
  const headers = { accept: "application/json", authorization: "Bearer " + token };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(new URL("/api/device/" + action, app), {
    method, headers, body, signal: AbortSignal.timeout(8000), redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new RequestError(response.status, action);
  }
  return response.json();
}

const client = connect(broker.toString(), {
  clientId: "pawsense-bridge-" + deviceId,
  clean: false,
  resubscribe: false,
  reconnectPeriod: 2500,
  username: process.env.MQTT_USERNAME,
  password: process.env.MQTT_PASSWORD,
});

let ready = false;
let lastSchedule;
let pollingCommand = false;
let syncingSchedule = false;

client.handleMessage = (packet, done) => {
  const route = inboundTopics.get(packet.topic);
  if (!route) {
    done();
    return;
  }
  void api(route, "POST", packet.payload.toString("utf8")).then(
    () => done(),
    (error) => {
      console.error("MQTT ingest:", error.message);
      if ([400, 409, 413, 415].includes(error.status)) {
        done();
      } else {
        // Keep the QoS 1 message unacknowledged for redelivery from the broker session.
        done(error);
        client.stream.destroy();
      }
    },
  );
};

async function sendCommands() {
  if (!ready || pollingCommand) return;
  pollingCommand = true;
  try {
    const { commands } = await api("commands", "POST");
    for (const command of commands) {
      await client.publishAsync(prefix + "commands", JSON.stringify(command), { qos: 1, retain: false });
    }
  } catch (error) {
    console.error("MQTT commands:", error.message);
  } finally {
    pollingCommand = false;
  }
}

async function pushSchedules() {
  if (!ready || syncingSchedule) return;
  syncingSchedule = true;
  try {
    const payload = JSON.stringify(await api("schedules?feed=weighed", "GET"));
    if (payload === lastSchedule) return;
    await client.publishAsync(prefix + "schedules", payload, { qos: 1, retain: true });
    lastSchedule = payload;
  } catch (error) {
    console.error("MQTT schedules:", error.message);
  } finally {
    syncingSchedule = false;
  }
}

client.on("connect", async () => {
  try {
    await client.subscribeAsync([...inboundTopics.keys()], { qos: 1 });
    ready = true;
    lastSchedule = undefined;
    console.log("PawSense MQTT bridge connected for " + deviceId);
    void sendCommands();
    void pushSchedules();
  } catch (error) {
    console.error("MQTT subscribe:", error.message);
    client.stream.destroy();
  }
});
client.on("close", () => { ready = false; });
client.on("error", (error) => console.error("MQTT:", error.code ?? error.name));

const commandTimer = setInterval(sendCommands, 2500);
const scheduleTimer = setInterval(pushSchedules, 10_000);

function stop() {
  clearInterval(commandTimer);
  clearInterval(scheduleTimer);
  client.end(true);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
