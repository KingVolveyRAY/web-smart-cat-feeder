#include <Arduino.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <U8g2lib.h>
#include <WiFi.h>
#include <esp_http_client.h>
#include <esp_random.h>
#include <math.h>
#include <sdkconfig.h>
#include <string.h>
#include <time.h>

#if defined(CONFIG_MBEDTLS_CERTIFICATE_BUNDLE) && CONFIG_MBEDTLS_CERTIFICATE_BUNDLE
#include <esp_crt_bundle.h>
#endif

// Isi konfigurasi ini di Arduino IDE sebelum upload.
constexpr char WIFI_SSID[] = "PawSenseTest";
constexpr char WIFI_PASSWORD[] = "";
constexpr char DEVICE_TOKEN[] = "";
constexpr char BASE_URL[] = "https://web-smart-cat-feeder.vercel.app";
constexpr char ROOT_CA[] = "";

constexpr uint8_t TANK_TRIG = 5, TANK_ECHO = 34;
constexpr uint8_t FOOD_SDA = 21, FOOD_SCL = 17;
constexpr uint8_t WATER_SDA = 16, WATER_SCL = 4;
constexpr uint8_t MOTOR_PINS[] = {13, 12, 14, 27};
constexpr uint8_t HALF_STEPS[] = {1, 3, 2, 6, 4, 12, 8, 9};
constexpr uint16_t TEST_STEPS = 512;
constexpr uint32_t STEP_DELAY_MS = 3;
constexpr uint32_t SAMPLE_INTERVAL_MS = 500;
constexpr uint32_t SAMPLE_MAX_AGE_MS = 2000;
constexpr uint32_t WIFI_RETRY_MS = 15000;
constexpr uint32_t SCHEDULE_SYNC_MS = 10000;
constexpr uint8_t MAX_SCHEDULES = 24;
constexpr time_t WIB_OFFSET_SECONDS = 7 * 3600;

U8G2_SSD1306_128X64_NONAME_F_SW_I2C foodDisplay(U8G2_R0, FOOD_SCL, FOOD_SDA, U8X8_PIN_NONE);
U8G2_SSD1306_128X64_NONAME_F_SW_I2C waterDisplay(U8G2_R0, WATER_SCL, WATER_SDA, U8X8_PIN_NONE);
Preferences prefs;

struct TankCalibration {
  float emptyCm = 0;
  float fullCm = 0;
} tank;

enum class Result : uint8_t { Empty, Pending, Completed, Failed };
struct CommandReceipt {
  char id[37] = {};
  Result result = Result::Empty;
} receipt;

struct FeedSchedule {
  char id[37];
  uint16_t minute;
};

struct SchedulePlan {
  uint8_t count = 0;
  FeedSchedule entries[MAX_SCHEDULES] = {};
} schedulePlan;

enum class ScheduledResult : uint8_t { Attempted, Completed, Reported };
struct ScheduledRun {
  char scheduleId[37];
  char eventId[37];
  time_t at;
  ScheduledResult result;
};

struct ScheduleLog {
  int date = 0;
  uint8_t count = 0;
  ScheduledRun runs[MAX_SCHEDULES] = {};
} scheduleLog;

struct HttpReply {
  String *body;
  bool overflow = false;
};

bool prefsReady = false;
bool ackPending = false;
bool apiReady = false;
bool scheduleReady = false;
bool ntpStarted = false;
bool armed = false;
bool motorRunning = false;
bool localMotorRequested = false;
uint8_t stepIndex = 0;
float distanceCm = NAN;
uint32_t lastSample = 0;
uint32_t lastWifiAttempt = 0, lastScheduleSync = 0, lastScheduleReport = 0;
uint32_t lastTelemetry = 0, lastCommandPoll = 0, lastAck = 0;
String serialLine;

bool clockReady() {
  return time(nullptr) >= 1704067200;
}

tm wibTime(time_t now) {
  now += WIB_OFFSET_SECONDS;
  tm local{};
  gmtime_r(&now, &local);
  return local;
}

void formatUtc(time_t now, char timestamp[25]) {
  tm utc{};
  gmtime_r(&now, &utc);
  strftime(timestamp, 25, "%Y-%m-%dT%H:%M:%S.000Z", &utc);
}

bool freshDistance() {
  return isfinite(distanceCm) && millis() - lastSample <= SAMPLE_MAX_AGE_MS;
}

float tankPercent() {
  const float span = tank.emptyCm - tank.fullCm;
  if (!freshDistance() || tank.fullCm < 2.0f || span < 2.0f) return NAN;
  return constrain(100.0f * (tank.emptyCm - distanceCm) / span, 0.0f, 100.0f);
}

void drawDisplays() {
  foodDisplay.clearBuffer();
  foodDisplay.drawStr(0, 12, "PAKAN - UJI MOTOR");
  foodDisplay.drawStr(0, 33, motorRunning ? "MOTOR BERPUTAR" : armed ? "MOTOR SIAP" : "MOTOR DISARM");
  foodDisplay.drawStr(0, 55, apiReady ? "API PawSense siap" : WiFi.isConnected() ? "WiFi tersambung" : "WiFi offline");
  foodDisplay.sendBuffer();

  char line[24];
  waterDisplay.clearBuffer();
  waterDisplay.drawStr(0, 12, "AIR - ULTRASONIK");
  if (freshDistance()) {
    snprintf(line, sizeof(line), "Jarak %.1f cm", distanceCm);
    waterDisplay.drawStr(0, 32, line);
  } else {
    waterDisplay.drawStr(0, 32, "Echo belum terbaca");
  }
  const float percent = tankPercent();
  if (isfinite(percent)) {
    snprintf(line, sizeof(line), "Tangki %.0f%%", percent);
    waterDisplay.drawStr(0, 55, line);
  } else {
    waterDisplay.drawStr(0, 55, "Kalibrasi tangki");
  }
  waterDisplay.sendBuffer();
}

void readTank() {
  digitalWrite(TANK_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TANK_TRIG, LOW);
  const unsigned long pulse = pulseIn(TANK_ECHO, HIGH, 25000);
  distanceCm = pulse >= 117 ? pulse * 0.01715f : NAN;
  lastSample = millis();
}

void saveTankPoint(bool empty) {
  if (!freshDistance()) {
    Serial.println("Tunggu pembacaan ECHO yang valid.");
    return;
  }
  TankCalibration next = tank;
  if (empty) next.emptyCm = distanceCm;
  else next.fullCm = distanceCm;
  if (next.emptyCm > 0 && next.fullCm > 0 && next.emptyCm - next.fullCm < 2.0f) {
    Serial.println("Jarak kosong harus minimal 2 cm lebih jauh dari jarak penuh. RESET TANK untuk mengulang.");
    return;
  }
  tank = next;
  const bool saved = prefsReady && prefs.putBytes("tank", &tank, sizeof(tank)) == sizeof(tank);
  Serial.printf("Titik %s %.1f cm (%s).\n", empty ? "kosong" : "penuh", distanceCm,
                saved ? "tersimpan" : "berlaku hingga restart");
  drawDisplays();
}

void readSerial() {
  while (Serial.available()) {
    const char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') {
      if (serialLine.length() < 48) serialLine += c;
      continue;
    }
    serialLine.trim();
    serialLine.toUpperCase();
    if (serialLine == "STATUS") {
      Serial.printf("WiFi=%s NTP=%s API=%s jarak=%.1f cm tangki=%.1f%% motor=%s\n",
                    WiFi.isConnected() ? "tersambung" : "offline", clockReady() ? "siap" : "menunggu",
                    apiReady ? "siap" : "menunggu", distanceCm, tankPercent(),
                    motorRunning ? "berputar" : armed ? "siap" : "disarm");
      if (clockReady()) {
        const tm local = wibTime(time(nullptr));
        Serial.printf("Jam %02d:%02d:%02d WIB | jadwal %u aktif | sinkron %s\n",
                      local.tm_hour, local.tm_min, local.tm_sec, static_cast<unsigned>(schedulePlan.count),
                      scheduleReady ? "siap" : "menunggu");
      }
    } else if (serialLine == "DISARM") {
      armed = false;
      localMotorRequested = false;
      Serial.println("Motor dinonaktifkan.");
    } else if (motorRunning) {
      Serial.println("Tunggu uji motor selesai.");
    } else if (serialLine == "ARM") {
      armed = prefsReady;
      Serial.println(armed ? "Motor siap untuk uji." : "Penyimpanan tidak siap. Motor tetap nonaktif.");
    } else if (serialLine == "TEST MOTOR") {
      localMotorRequested = armed;
      if (!armed) Serial.println("Ketik ARM untuk mengizinkan uji motor.");
    } else if (serialLine == "TANK EMPTY" || serialLine == "TANK FULL") {
      saveTankPoint(serialLine == "TANK EMPTY");
    } else if (serialLine == "RESET TANK") {
      tank = {};
      const bool saved = prefsReady && prefs.putBytes("tank", &tank, sizeof(tank)) == sizeof(tank);
      Serial.println(saved ? "Kalibrasi tangki dihapus." : "Kalibrasi tangki dihapus hingga restart.");
      drawDisplays();
    } else if (serialLine.length()) {
      Serial.println("STATUS | TANK EMPTY | TANK FULL | RESET TANK | ARM | TEST MOTOR | DISARM");
    }
    serialLine = "";
  }
}

bool runTestMotor() {
  Serial.println("Motor mulai uji 512 half-step.");
  motorRunning = true;
  drawDisplays();
  uint16_t steps = 0;
  for (; steps < TEST_STEPS; ++steps) {
    readSerial();
    if (!armed) break;
    stepIndex = (stepIndex + 1) % sizeof(HALF_STEPS);
    for (size_t pin = 0; pin < sizeof(MOTOR_PINS); ++pin) {
      digitalWrite(MOTOR_PINS[pin], (HALF_STEPS[stepIndex] >> pin) & 1);
    }
    delay(STEP_DELAY_MS);
  }
  for (uint8_t pin : MOTOR_PINS) digitalWrite(pin, LOW);
  motorRunning = false;
  drawDisplays();
  Serial.println(steps == TEST_STEPS ? "Motor selesai uji." : "Motor dihentikan.");
  return steps == TEST_STEPS;
}

esp_err_t readHttp(esp_http_client_event_t *event) {
  if (event->event_id != HTTP_EVENT_ON_DATA) return ESP_OK;
  auto &reply = *static_cast<HttpReply *>(event->user_data);
  if (reply.body && !reply.overflow && event->data_len > 0) {
    reply.overflow = reply.body->length() + event->data_len > 16384 ||
      !reply.body->concat(static_cast<const char *>(event->data), event->data_len);
  }
  return ESP_OK;
}

int requestApi(const char *path, esp_http_client_method_t method,
               const JsonDocument *document = nullptr, String *response = nullptr) {
  const String url = String(BASE_URL) + path;
  const String bearer = String("Bearer ") + DEVICE_TOKEN;
  String body;
  if (document) serializeJson(*document, body);

  HttpReply reply{response};
  esp_http_client_config_t config{};
  config.url = url.c_str();
  config.method = method;
  config.timeout_ms = 4000;
  config.disable_auto_redirect = true;
  config.event_handler = readHttp;
  config.user_data = &reply;
  if (ROOT_CA[0]) {
    config.cert_pem = ROOT_CA;
  } else {
#if defined(CONFIG_MBEDTLS_CERTIFICATE_BUNDLE) && CONFIG_MBEDTLS_CERTIFICATE_BUNDLE
    config.crt_bundle_attach = esp_crt_bundle_attach;
#else
    Serial.println("HTTPS perlu bundle sertifikat ESP32 atau ROOT_CA.");
    return -1;
#endif
  }

  esp_http_client_handle_t client = esp_http_client_init(&config);
  if (!client) return -1;
  esp_http_client_set_header(client, "Authorization", bearer.c_str());
  if (method == HTTP_METHOD_POST) {
    esp_http_client_set_header(client, "Content-Type", "application/json");
    esp_http_client_set_post_field(client, body.c_str(), body.length());
  }
  const esp_err_t result = esp_http_client_perform(client);
  const int status = result == ESP_OK && !reply.overflow ? esp_http_client_get_status_code(client) : -1;
  if (result != ESP_OK) Serial.printf("HTTPS %s: %s\n", path, esp_err_to_name(result));
  esp_http_client_cleanup(client);
  return status;
}

void sendTelemetry(float percent) {
  char timestamp[25];
  formatUtc(time(nullptr), timestamp);
  JsonDocument doc;
  doc["observedAt"] = timestamp;
  doc["foodG"] = 0;     // Placeholder untuk kolom wajib API selama uji tanpa load cell.
  doc["waterMl"] = 0;
  doc["waterLevel"] = percent;
  doc["pumpOn"] = false;
  doc["uvFood"] = "off";
  doc["uvWater"] = "off";
  doc["lidClosed"] = false;
  doc["auger"] = "idle";
  const int32_t rssi = WiFi.RSSI();
  if (rssi >= -120 && rssi <= 0) doc["rssi"] = rssi;
  const int status = requestApi("/api/device/telemetry", HTTP_METHOD_POST, &doc);
  Serial.printf("Telemetri HTTP %d | tangki %.1f%%\n", status, percent);
}

bool saveReceipt() {
  return prefsReady && prefs.putBytes("receipt", &receipt, sizeof(receipt)) == sizeof(receipt);
}

bool commandIsCurrent(const char *expiry) {
  tm utc{};
  const char *suffix = strptime(expiry, "%Y-%m-%dT%H:%M:%S", &utc);
  if (!suffix || (strcmp(suffix, "Z") && (strlen(suffix) != 5 || suffix[0] != '.' || suffix[4] != 'Z'))) {
    return false;
  }
  return mktime(&utc) > time(nullptr);  // configTime memakai UTC.
}

void pollCommand() {
  String response;
  const int status = requestApi("/api/device/commands", HTTP_METHOD_POST, nullptr, &response);
  if (status != 200) {
    Serial.printf("Ambil perintah HTTP %d\n", status);
    return;
  }
  JsonDocument doc;
  if (deserializeJson(doc, response)) {
    Serial.println("Respons perintah gagal dibaca.");
    return;
  }
  const JsonObjectConst command = doc["commands"][0].as<JsonObjectConst>();
  const char *id = command["id"] | "";
  if (strlen(id) != 36) return;
  if (strcmp(receipt.id, id) == 0) {
    ackPending = true;
    return;
  }

  strlcpy(receipt.id, id, sizeof(receipt.id));
  receipt.result = Result::Failed;
  const char *kind = command["kind"] | "";
  const int grams = command["grams"] | 0;
  if (armed && strcmp(kind, "feed") == 0 && grams >= 10 && grams <= 100 &&
      commandIsCurrent(command["expiresAt"] | "")) {
    receipt.result = Result::Pending;
    if (saveReceipt()) {
      receipt.result = runTestMotor() ? Result::Completed : Result::Failed;
    } else {
      Serial.println("ID perintah gagal disimpan. Motor tetap nonaktif.");
      receipt.result = Result::Failed;
    }
  } else {
    Serial.println("Perintah tidak dijalankan. Periksa ARM dan jenis perintah.");
  }
  saveReceipt();
  ackPending = true;
}

void sendAck() {
  const bool completed = receipt.result == Result::Completed;
  JsonDocument doc;
  doc["id"] = receipt.id;
  doc["status"] = completed ? "completed" : "failed";
  if (completed) doc["dispensedG"] = 0;
  const int status = requestApi("/api/device/ack", HTTP_METHOD_POST, &doc);
  Serial.printf("Konfirmasi perintah %s | HTTP %d\n", completed ? "completed" : "failed", status);
  if (status == 200 || status == 409) ackPending = false;
}

bool readSchedulePlan(const String &response, SchedulePlan &plan) {
  JsonDocument doc;
  if (deserializeJson(doc, response) || strcmp(doc["timeZone"] | "", "Asia/Jakarta") != 0) return false;
  const JsonArrayConst entries = doc["schedules"].as<JsonArrayConst>();
  if (entries.isNull()) return false;
  for (JsonObjectConst entry : entries) {
    if (!(entry["enabled"] | false)) continue;
    const char *id = entry["id"] | "";
    const char *hhmm = entry["time"] | "";
    int hour = 0, minute = 0;
    if (plan.count == MAX_SCHEDULES || strlen(id) != 36 || strlen(hhmm) != 5 ||
        sscanf(hhmm, "%2d:%2d", &hour, &minute) != 2 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return false;
    }
    FeedSchedule &schedule = plan.entries[plan.count++];
    strlcpy(schedule.id, id, sizeof(schedule.id));
    schedule.minute = hour * 60 + minute;
  }
  return true;
}

void syncSchedules() {
  String response;
  const bool wasReady = scheduleReady;
  const int status = requestApi("/api/device/schedules", HTTP_METHOD_GET, nullptr, &response);
  if (!apiReady || status != 200) Serial.printf("Tes koneksi PawSense: HTTP %d\n", status);
  if (status != 200) {
    scheduleReady = false;
    return;
  }
  apiReady = true;
  SchedulePlan incoming{};
  scheduleReady = readSchedulePlan(response, incoming);
  if (!scheduleReady) {
    Serial.println("Daftar jadwal tidak valid. Periksa respons API dan batas 24 jadwal aktif.");
    return;
  }
  bool changed = !wasReady || incoming.count != schedulePlan.count;
  for (uint8_t i = 0; i < incoming.count && !changed; ++i) {
    changed = incoming.entries[i].minute != schedulePlan.entries[i].minute ||
      strcmp(incoming.entries[i].id, schedulePlan.entries[i].id) != 0;
  }
  schedulePlan = incoming;
  if (changed) Serial.printf("Jadwal tersinkron: %u aktif (WIB).\n", static_cast<unsigned>(schedulePlan.count));
}

bool saveScheduleLog() {
  return prefsReady && prefs.putBytes("schedule-log", &scheduleLog, sizeof(scheduleLog)) == sizeof(scheduleLog);
}

ScheduledRun *pendingScheduledEvent() {
  for (uint8_t i = 0; i < scheduleLog.count; ++i) {
    if (scheduleLog.runs[i].result == ScheduledResult::Completed) return &scheduleLog.runs[i];
  }
  return nullptr;
}

void makeEventId(char id[37]) {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  snprintf(id, 37, "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
           bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]);
}

void runScheduledTest() {
  if (!armed || !scheduleReady || !schedulePlan.count) return;
  const time_t now = time(nullptr);
  const tm local = wibTime(now);
  const int date = (local.tm_year + 1900) * 10000 + (local.tm_mon + 1) * 100 + local.tm_mday;
  if (date < scheduleLog.date) return;
  if (date != scheduleLog.date) {
    if (pendingScheduledEvent()) return;
    scheduleLog = {};
    scheduleLog.date = date;
  }
  if (scheduleLog.count >= MAX_SCHEDULES) return;

  const int minute = local.tm_hour * 60 + local.tm_min;
  for (uint8_t i = 0; i < schedulePlan.count; ++i) {
    const FeedSchedule &schedule = schedulePlan.entries[i];
    if (schedule.minute != minute) continue;
    for (uint8_t j = 0; j < scheduleLog.count; ++j) {
      if (strcmp(scheduleLog.runs[j].scheduleId, schedule.id) == 0) return;
    }
    ScheduledRun &run = scheduleLog.runs[scheduleLog.count++];
    strlcpy(run.scheduleId, schedule.id, sizeof(run.scheduleId));
    makeEventId(run.eventId);
    run.at = now;
    run.result = ScheduledResult::Attempted;
    if (!saveScheduleLog()) {
      --scheduleLog.count;
      armed = false;
      Serial.println("Catatan jadwal gagal disimpan. Motor DISARM.");
      return;
    }
    Serial.printf("Jadwal %02d:%02d WIB | mulai uji stepper.\n", local.tm_hour, local.tm_min);
    if (runTestMotor()) {
      run.result = ScheduledResult::Completed;
      if (!saveScheduleLog()) Serial.println("Konfirmasi jadwal tersimpan hingga restart.");
    }
    return;
  }
}

void reportScheduledEvent() {
  ScheduledRun *run = pendingScheduledEvent();
  if (!run || millis() - lastScheduleReport < 2500) return;
  lastScheduleReport = millis();
  char timestamp[25];
  formatUtc(run->at, timestamp);
  JsonDocument doc;
  doc["id"] = run->eventId;
  doc["kind"] = "scheduled_feed";
  doc["observedAt"] = timestamp;
  doc["dispensedG"] = 0;
  const int status = requestApi("/api/device/events", HTTP_METHOD_POST, &doc);
  Serial.printf("Konfirmasi jadwal HTTP %d\n", status);
  if (status == 200) {
    run->result = ScheduledResult::Reported;
    saveScheduleLog();
  }
}

void connectWifiFromScan() {
  const int16_t count = WiFi.scanNetworks();
  int best = -1;
  int32_t strongest = -128;
  for (int i = 0; i < count && i <= UINT8_MAX; ++i) {
    if (WiFi.SSID(i) == WIFI_SSID && WiFi.RSSI(i) > strongest) {
      best = i;
      strongest = WiFi.RSSI(i);
    }
  }

  uint8_t bssid[6];
  const int32_t channel = best >= 0 ? WiFi.channel(best) : 0;
  const bool found = best >= 0 && WiFi.BSSID(best, bssid) != nullptr;
  WiFi.scanDelete();
  lastWifiAttempt = millis();
  if (found) {
    Serial.printf("Scan WiFi: target cocok | kanal %ld | RSSI %ld dBm\n",
                  static_cast<long>(channel), static_cast<long>(strongest));
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD, channel, bssid);
  } else if (count < 0) {
    Serial.printf("Scan WiFi gagal | kode %d\n", static_cast<int>(count));
  } else {
    Serial.printf("Scan WiFi: %d jaringan, SSID target belum terlihat.\n", static_cast<int>(count));
  }
}

void serviceNetwork() {
  if (!WiFi.isConnected()) {
    apiReady = false;
    scheduleReady = false;
    if (WIFI_SSID[0] && millis() - lastWifiAttempt >= WIFI_RETRY_MS) {
      WiFi.disconnect(false, false);
      connectWifiFromScan();
    }
    return;
  }
  if (!ntpStarted) {
    configTime(0, 0, "id.pool.ntp.org", "time.cloudflare.com", "pool.ntp.org");
    ntpStarted = true;
    Serial.println("Menunggu sinkronisasi NTP.");
  }
  if (!clockReady() || strlen(DEVICE_TOKEN) < 24) return;
  if (!lastScheduleSync || millis() - lastScheduleSync >= SCHEDULE_SYNC_MS) {
    lastScheduleSync = millis();
    syncSchedules();
  }
  if (!apiReady) return;

  reportScheduledEvent();
  runScheduledTest();
  if (ackPending && millis() - lastAck >= 1500) {
    lastAck = millis();
    sendAck();
  }
  const float percent = tankPercent();
  if (isfinite(percent) && (!lastTelemetry || millis() - lastTelemetry >= 6000)) {
    lastTelemetry = millis();
    sendTelemetry(percent);
  }
  if (!ackPending && millis() - lastCommandPoll >= 3000) {
    lastCommandPoll = millis();
    pollCommand();
  }
}

void setup() {
  Serial.begin(115200);
  for (uint8_t pin : MOTOR_PINS) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  pinMode(TANK_TRIG, OUTPUT);
  digitalWrite(TANK_TRIG, LOW);
  pinMode(TANK_ECHO, INPUT);

  prefsReady = prefs.begin("pawsense-uji", false);
  if (prefsReady) {
    if (prefs.getBytesLength("tank") == sizeof(tank)) prefs.getBytes("tank", &tank, sizeof(tank));
    if (prefs.getBytesLength("schedule-log") == sizeof(scheduleLog)) {
      prefs.getBytes("schedule-log", &scheduleLog, sizeof(scheduleLog));
      if (scheduleLog.count > MAX_SCHEDULES) scheduleLog = {};
      for (uint8_t i = 0; i < scheduleLog.count; ++i) {
        scheduleLog.runs[i].scheduleId[36] = '\0';
        scheduleLog.runs[i].eventId[36] = '\0';
      }
    }
    if (prefs.getBytesLength("receipt") == sizeof(receipt)) {
      prefs.getBytes("receipt", &receipt, sizeof(receipt));
      receipt.id[36] = '\0';
      ackPending = strlen(receipt.id) == 36;
      if (receipt.result == Result::Pending) {
        receipt.result = Result::Failed;
        saveReceipt();
      }
    }
  }

  foodDisplay.setI2CAddress(0x3C << 1);
  waterDisplay.setI2CAddress(0x3C << 1);
  foodDisplay.begin();
  waterDisplay.begin();
  foodDisplay.setFont(u8g2_font_6x12_tf);
  waterDisplay.setFont(u8g2_font_6x12_tf);
  drawDisplays();

  Serial.printf("PawSense uji 4 komponen + jadwal WIB | chip %s | ketik STATUS.\n", ESP.getChipModel());
  if (strlen(DEVICE_TOKEN) < 24) Serial.println("Isi DEVICE_TOKEN untuk tes API PawSense.");
  if (!WIFI_SSID[0]) {
    Serial.println("Isi WIFI_SSID dan WIFI_PASSWORD untuk jaringan 2,4 GHz.");
    return;
  }
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
      const auto reason = static_cast<wifi_err_reason_t>(info.wifi_sta_disconnected.reason);
      Serial.printf("WiFi offline | kode %u (%s)\n", static_cast<unsigned>(reason), WiFi.STA.disconnectReasonName(reason));
    } else if (event == ARDUINO_EVENT_WIFI_STA_CONNECTED) {
      Serial.println("WiFi terasosiasi. Menunggu alamat IP.");
    } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
      Serial.println("WiFi tersambung dan IP diterima.");
    }
  });
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);
  connectWifiFromScan();
}

void loop() {
  if (millis() - lastSample >= SAMPLE_INTERVAL_MS) {
    readTank();
    drawDisplays();
  }
  readSerial();
  if (localMotorRequested) {
    localMotorRequested = false;
    if (armed) runTestMotor();
  }
  serviceNetwork();
  delay(5);
}
