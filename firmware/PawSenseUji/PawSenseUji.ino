#include <Arduino.h>
#include <ArduinoJson.h>
#include <HX711.h>
#include <Preferences.h>
#include <U8g2lib.h>
#include <WiFi.h>
#include <driver/gpio.h>
#include <esp_http_client.h>
#include <esp_random.h>
#include <math.h>
#include <sdkconfig.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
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
constexpr bool BOWL_FLOAT_CONNECTED = false;
// HIGH turns on the transistor that pulls a LOW-trigger relay input to GND.
constexpr uint8_t PUMP_ON_LEVEL = HIGH;
constexpr uint8_t PUMP_OFF_LEVEL = PUMP_ON_LEVEL == HIGH ? LOW : HIGH;

constexpr uint8_t TANK_TRIG = 5, TANK_ECHO = 34;
constexpr uint8_t PUMP_PIN = 25, BOWL_FLOAT_PIN = 32;
constexpr uint8_t FOOD_DT = 18, FOOD_SCK = 19;
constexpr uint8_t WATER_DT = 33, WATER_SCK = 26;
constexpr uint8_t FOOD_SDA = 21, FOOD_SCL = 17;
constexpr uint8_t WATER_SDA = 16, WATER_SCL = 4;
constexpr uint8_t MOTOR_PINS[] = {13, 12, 14, 27};
constexpr uint8_t FULL_STEP_PHASES[] = {0b0011, 0b0110, 0b1100, 0b1001};
constexpr uint32_t SAMPLE_INTERVAL_MS = 500;
constexpr uint32_t SAMPLE_MAX_AGE_MS = 2000;
constexpr uint32_t PUMP_MANUAL_MS = 3000;
constexpr uint32_t PUMP_AUTO_LIMIT_MS = 8000;
constexpr uint32_t BOWL_LOW_CONFIRM_MS = 1500;
constexpr float MIN_TANK_PERCENT = 20.0f;
constexpr float MAX_SCALE_G = 5000.0f;
constexpr uint32_t WIFI_RETRY_MS = 15000;
constexpr uint32_t TELEMETRY_INTERVAL_MS = 6000;
constexpr uint32_t API_RETRY_MIN_MS = 1500;
constexpr uint32_t API_RETRY_MAX_MS = 6000;
constexpr uint32_t SCHEDULE_SYNC_MS = 10000;
constexpr uint8_t MAX_SCHEDULES = 24;
constexpr uint8_t MIN_PORTION_G = 10, MAX_PORTION_G = 100;
constexpr time_t WIB_OFFSET_SECONDS = 7 * 3600;

enum class FeedFault : uint8_t { None, Disarmed, Scale, BowlMoved, NoFlow, Limit };

// The ESP32 loop supplies newly converted weights and writes the coil pattern
// when tick() returns true. All weight decisions happen with the motor stopped.
class FeedCycle {
 public:
  static constexpr uint16_t StepsPerTurn = 2048;
  static constexpr uint32_t MaxRunMs = 150000;

  void start(float grams, uint32_t now) {
    *this = {};
    targetG = grams;
    startedAt = now;
    startWeighing(now);
  }

  void startMotorTest(uint32_t now) {
    *this = {};
    startedAt = now;
    motorTest = true;
    startTurning(StepsPerTurn, now);
  }

  bool active() const { return phase == Phase::Weighing || phase == Phase::Turning; }
  bool turning() const { return phase == Phase::Turning; }
  bool done() const { return phase == Phase::Finished; }
  bool succeeded() const { return done() && fault == FeedFault::None; }
  FeedFault fault = FeedFault::None;
  float measuredG = NAN;
  uint32_t steps = 0;

  bool tick(uint32_t now, bool armed, float weightG, uint32_t sampledAt) {
    if (!active()) return false;
    if (!armed || now - startedAt >= MaxRunMs) {
      finish(armed ? FeedFault::Limit : FeedFault::Disarmed);
      return false;
    }
    if (turning()) {
      if (now - lastStepAt < stepDelay()) return false;
      if (!stepsLeft) {
        if (motorTest) finish(FeedFault::None);
        else startWeighing(now);
        return false;
      }
      --stepsLeft;
      ++burstSteps;
      ++steps;
      lastStepAt = now;
      return true;
    }
    if (now - weighingSince >= WeighTimeoutMs) {
      finish(FeedFault::Scale);
      return false;
    }
    const uint32_t sampleAge = now - sampledAt;
    if (sampleAge > 250 || now - weighingSince < SettleMs + sampleAge ||
        sampledAt == lastSampleAt || !isfinite(weightG)) return false;
    lastSampleAt = sampledAt;
    if (!sampleCount || weightG < sampleHigh - StableSpanG || weightG > sampleLow + StableSpanG) {
      sampleCount = 0;
      sampleLow = sampleHigh = weightG;
      sampleSum = 0;
    }
    sampleLow = fminf(sampleLow, weightG);
    sampleHigh = fmaxf(sampleHigh, weightG);
    sampleSum += weightG;
    if (++sampleCount == StableSamples) useWeight(sampleSum / sampleCount, now);
    return false;
  }

 private:
  enum class Phase : uint8_t { Idle, Weighing, Turning, Finished };
  static constexpr uint32_t CruiseStepMs = 4;
  static constexpr uint16_t RampStageSteps = 16;
  static constexpr uint32_t SettleMs = 260;
  static constexpr uint32_t WeighTimeoutMs = 7000;
  static constexpr uint32_t MaxSteps = 10UL * StepsPerTurn;
  static constexpr uint16_t CoarseSteps = 512, MediumSteps = 256, FineSteps = 64;
  static constexpr uint8_t StableSamples = 4;
  static constexpr float StableSpanG = 1.4f;
  Phase phase = Phase::Idle;
  bool motorTest = false;
  float targetG = 0.0f, baselineG = NAN, lastProgressG = 0.0f;
  uint32_t startedAt = 0, weighingSince = 0, lastStepAt = 0, lastSampleAt = 0, lastProgressStep = 0;
  uint16_t stepsLeft = 0, burstSteps = 0;
  uint8_t sampleCount = 0;
  float sampleLow = 0.0f, sampleHigh = 0.0f, sampleSum = 0.0f;

  void startWeighing(uint32_t now) {
    phase = Phase::Weighing;
    weighingSince = now;
    sampleCount = 0;
  }

  void startTurning(uint16_t count, uint32_t now) {
    phase = Phase::Turning;
    stepsLeft = count;
    burstSteps = 0;
    lastStepAt = now - stepDelay();
  }

  uint32_t stepDelay() const {
    const uint16_t edge = burstSteps < stepsLeft ? burstSteps : stepsLeft;
    // Ramp each burst through 6, 5, and 4 ms per full step.
    if (edge < RampStageSteps) return CruiseStepMs + 2;
    if (edge < 2 * RampStageSteps) return CruiseStepMs + 1;
    return CruiseStepMs;
  }

  void finish(FeedFault reason) {
    fault = reason;
    phase = Phase::Finished;
  }

  void useWeight(float weightG, uint32_t now) {
    if (!isfinite(baselineG)) baselineG = weightG;
    const float addedG = weightG - baselineG;
    // A lifted bowl or sudden external load cannot be used to verify a portion.
    if (addedG < -4.0f || (isfinite(measuredG) && fabsf(addedG - measuredG) > 25.0f) ||
        (isfinite(measuredG) && addedG < measuredG - 4.0f) || addedG > targetG + 8.0f) {
      finish(FeedFault::BowlMoved);
      return;
    }
    measuredG = fmaxf(0.0f, addedG);
    if (measuredG >= targetG - 0.6f) {
      finish(FeedFault::None);
      return;
    }
    if (measuredG >= lastProgressG + 0.8f) {
      lastProgressG = measuredG;
      lastProgressStep = steps;
    }
    const uint32_t noFlowSteps = (lastProgressStep ? 2UL : 3UL) * StepsPerTurn;
    if (steps - lastProgressStep >= noFlowSteps) {
      finish(FeedFault::NoFlow);
      return;
    }
    if (steps >= MaxSteps) {
      finish(FeedFault::Limit);
      return;
    }
    const float headroom = targetG - measuredG;
    uint16_t desired = FineSteps;
    if (headroom > 25.0f) desired = CoarseSteps;
    else if (headroom > 10.0f) desired = MediumSteps;
    const uint32_t remaining = MaxSteps - steps;
    startTurning(remaining < desired ? static_cast<uint16_t>(remaining) : desired, now);
  }
};

U8G2_SSD1306_128X64_NONAME_F_SW_I2C foodDisplay(U8G2_R0, FOOD_SCL, FOOD_SDA, U8X8_PIN_NONE);
U8G2_SSD1306_128X64_NONAME_F_SW_I2C waterDisplay(U8G2_R0, WATER_SCL, WATER_SDA, U8X8_PIN_NONE);
Preferences prefs;

struct TankCalibration {
  float emptyCm = 0;
  float fullCm = 0;
};

struct TankState {
  TankCalibration calibration;
  float distanceCm = NAN;
  uint32_t observedAt = 0;

  float distance(uint32_t now) const {
    return now - observedAt <= SAMPLE_MAX_AGE_MS ? distanceCm : NAN;
  }

  float percent(uint32_t now) const {
    const float cm = distance(now);
    const float span = calibration.emptyCm - calibration.fullCm;
    if (!isfinite(cm) || !isfinite(span) || calibration.fullCm < 2.0f || span < 2.0f) return NAN;
    return constrain(100.0f * (calibration.emptyCm - cm) / span, 0.0f, 100.0f);
  }
} waterTank;

enum class PumpMode : uint8_t { Off, Manual, Auto };
enum class PumpFault : uint8_t { None, Tank, Timeout };

struct PumpState {
  PumpMode mode = PumpMode::Off;
  PumpFault fault = PumpFault::None;
  bool on = false;
  bool bowlLow = false;
  uint32_t lowSince = 0;
  uint32_t startedAt = 0;
  uint32_t revision = 0;
} waterPump;

portMUX_TYPE waterMux = portMUX_INITIALIZER_UNLOCKED;
portMUX_TYPE scaleMux = portMUX_INITIALIZER_UNLOCKED;
bool sensorTaskReady = false;

struct Calibration {
  float zero = NAN;
  float countsPerGram = 0;
};

struct ScaleReading {
  float raw = NAN;
  float latest = NAN;
  uint32_t sampledAt = 0;

  bool fresh(uint32_t now) const {
    return isfinite(raw) && now - sampledAt <= SAMPLE_MAX_AGE_MS;
  }
};

enum class ScaleStatus : uint8_t { Ready, Offline, Uncalibrated, Range };

struct BowlWeight {
  float grams;
  ScaleStatus status;
};

// The sensor task owns sampling. Calibration and portion control run on the Arduino loop.
struct BowlScale {
  HX711 sensor;
  Calibration cal;

  ScaleReading snapshot() const {
    portENTER_CRITICAL(&scaleMux);
    const ScaleReading copy = reading;
    portEXIT_CRITICAL(&scaleMux);
    return copy;
  }

  bool calibrated() const {
    return isfinite(cal.zero) && isfinite(cal.countsPerGram) && fabsf(cal.countsPerGram) >= 1.0f;
  }

  float gramsFrom(float counts) const {
    if (!calibrated()) return NAN;
    const float net = (counts - cal.zero) / cal.countsPerGram;
    if (!isfinite(net) || net < -5.0f || net > MAX_SCALE_G) return NAN;
    return fmaxf(0.0f, net);
  }

  BowlWeight weight() const {
    const ScaleReading copy = snapshot();
    if (!copy.fresh(millis())) return {NAN, ScaleStatus::Offline};
    if (!calibrated()) return {NAN, ScaleStatus::Uncalibrated};
    const float grams = gramsFrom(copy.raw);
    return {grams, isfinite(grams) ? ScaleStatus::Ready : ScaleStatus::Range};
  }

  void sample() {
    if (!sensor.is_ready()) return;
    const float value = sensor.read(5);
    const bool valid = sensor.getLastError() == HX711_OK && isfinite(value) &&
                       value > -8388608.0f && value < 8388607.0f;
    const uint32_t now = millis();
    portENTER_CRITICAL(&scaleMux);
    reading.latest = valid ? value : NAN;
    if (valid) {
      // Ignore isolated spikes for the display. The dispenser uses only new, unfiltered readings.
      if (reading.fresh(now)) {
        const float low = fminf(value, previous);
        const float high = fmaxf(value, previous);
        const float median = constrain(older, low, high);
        reading.raw += (median - reading.raw) * 0.28f;
      } else {
        reading.raw = value;
        previous = value;
      }
      older = previous;
      previous = value;
      reading.sampledAt = now;
    }
    portEXIT_CRITICAL(&scaleMux);
  }

 private:
  ScaleReading reading;
  float previous = NAN, older = NAN;
} foodScale, waterScale;

enum class Result : uint8_t { Empty, Pending, Completed, Failed, PumpCompleted };
struct LegacyReceipt {
  char id[37] = {};
  Result result = Result::Empty;
};
struct CommandReceipt : LegacyReceipt {
  float dispensedG = NAN;
} receipt;

struct FeedSchedule {
  char id[37];
  uint16_t minute;
  uint8_t grams;
};

struct SchedulePlan {
  uint8_t count = 0;
  FeedSchedule entries[MAX_SCHEDULES] = {};
} schedulePlan;

enum class ScheduledResult : uint8_t { Attempted, Completed, Reported, Failed };
struct LegacyScheduledRun {
  char scheduleId[37];
  char eventId[37];
  time_t at;
  ScheduledResult result;
};
struct LegacyScheduleLog {
  int date;
  uint8_t count;
  LegacyScheduledRun runs[MAX_SCHEDULES];
};

struct ScheduledRun : LegacyScheduledRun {
  float dispensedG = NAN;
};

struct ScheduleLog {
  int date = 0;
  uint8_t count = 0;
  ScheduledRun runs[MAX_SCHEDULES] = {};
} scheduleLog;

struct HttpReply {
  String *body = nullptr;
  bool overflow = false;
} apiReply;

esp_http_client_handle_t apiClient = nullptr;
bool prefsReady = false;
bool ackPending = false;
bool apiReady = false;
bool scheduleReady = false;
bool ntpStarted = false;
bool armed = false;
bool motorRunning = false;
bool localMotorRequested = false;
uint8_t stepIndex = 0;
enum class FeedSource : uint8_t { None, MotorTest, Command, Schedule };
FeedCycle feedCycle;
FeedSource feedSource = FeedSource::None;
FeedFault lastFeedFault = FeedFault::None;
uint8_t activeScheduleIndex = 0;
uint32_t lastDisplay = 0;
uint32_t lastWifiAttempt = 0, lastScheduleSync = 0, lastScheduleReport = 0;
uint32_t lastTelemetry = 0, lastTelemetryOk = 0, lastCommandPoll = 0, lastAck = 0;
uint32_t lastPumpRevision = 0;
uint32_t lastApiFailure = 0, apiRetryDelay = 0;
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

void formatUtc(time_t now, char timestamp[25], unsigned millisecond = 0) {
  tm utc{};
  gmtime_r(&now, &utc);
  strftime(timestamp, 25, "%Y-%m-%dT%H:%M:%S", &utc);
  snprintf(timestamp + 19, 6, ".%03uZ", millisecond);
}

TankState tankState() {
  portENTER_CRITICAL(&waterMux);
  const TankState state = waterTank;
  portEXIT_CRITICAL(&waterMux);
  return state;
}

PumpState pumpState() {
  portENTER_CRITICAL(&waterMux);
  const PumpState state = waterPump;
  portEXIT_CRITICAL(&waterMux);
  return state;
}

const char *pumpModeName(PumpMode mode) {
  switch (mode) {
    case PumpMode::Manual: return "manual";
    case PumpMode::Auto: return "auto";
    default: return "off";
  }
}

const char *pumpFaultName(PumpFault fault) {
  switch (fault) {
    case PumpFault::Tank: return "tank";
    case PumpFault::Timeout: return "timeout";
    default: return "";
  }
}

bool bowlNeedsWater() {
  return BOWL_FLOAT_CONNECTED && gpio_get_level(static_cast<gpio_num_t>(BOWL_FLOAT_PIN)) == LOW;
}

// The water task and command handlers call this under waterMux.
void applyPump(PumpMode mode, bool on, PumpFault fault, uint32_t now) {
  if (waterPump.mode == mode && waterPump.on == on && waterPump.fault == fault) return;
  if (waterPump.on != on) {
    gpio_set_level(static_cast<gpio_num_t>(PUMP_PIN), on ? PUMP_ON_LEVEL : PUMP_OFF_LEVEL);
    if (on) waterPump.startedAt = now;
  }
  waterPump.mode = mode;
  waterPump.on = on;
  waterPump.fault = fault;
  ++waterPump.revision;
}

bool setPumpMode(PumpMode mode) {
  portENTER_CRITICAL(&waterMux);
  const uint32_t now = millis();
  bool accepted = mode == PumpMode::Off;
  if (accepted) {
    applyPump(mode, false, PumpFault::None, now);
  } else if (sensorTaskReady && !waterPump.on) {
    if (mode == PumpMode::Auto && BOWL_FLOAT_CONNECTED) {
      waterPump.lowSince = now;
      applyPump(mode, false, PumpFault::None, now);
      accepted = true;
    } else if (mode == PumpMode::Manual && waterTank.percent(now) >= MIN_TANK_PERCENT &&
               (!BOWL_FLOAT_CONNECTED || bowlNeedsWater())) {
      applyPump(mode, true, PumpFault::None, now);
      accepted = true;
    }
  }
  portEXIT_CRITICAL(&waterMux);
  return accepted;
}

void servicePump() {
  portENTER_CRITICAL(&waterMux);
  const uint32_t now = millis();
  const bool belowLimit = bowlNeedsWater();
  if (belowLimit && !waterPump.bowlLow) waterPump.lowSince = now;
  waterPump.bowlLow = belowLimit;

  const bool autoMode = waterPump.mode == PumpMode::Auto;
  const bool tankReady = waterTank.percent(now) >= MIN_TANK_PERCENT;
  if (waterPump.on) {
    if (!tankReady) {
      applyPump(PumpMode::Off, false, PumpFault::Tank, now);
    } else if (BOWL_FLOAT_CONNECTED && !belowLimit) {
      applyPump(autoMode ? PumpMode::Auto : PumpMode::Off, false, PumpFault::None, now);
    } else if (now - waterPump.startedAt >= (autoMode ? PUMP_AUTO_LIMIT_MS : PUMP_MANUAL_MS)) {
      applyPump(PumpMode::Off, false, autoMode ? PumpFault::Timeout : PumpFault::None, now);
    }
  } else if (autoMode && tankReady && belowLimit && now - waterPump.lowSince >= BOWL_LOW_CONFIRM_MS) {
    applyPump(PumpMode::Auto, true, PumpFault::None, now);
  }
  portEXIT_CRITICAL(&waterMux);
}

const char *scaleStatusName(ScaleStatus status) {
  switch (status) {
    case ScaleStatus::Ready: return "ready";
    case ScaleStatus::Uncalibrated: return "uncalibrated";
    case ScaleStatus::Range: return "range";
    default: return "offline";
  }
}

const char *feedFaultName(FeedFault fault) {
  switch (fault) {
    case FeedFault::Disarmed: return "disarmed";
    case FeedFault::Scale: return "scale";
    case FeedFault::BowlMoved: return "bowl_moved";
    case FeedFault::NoFlow: return "no_flow";
    case FeedFault::Limit: return "limit";
    case FeedFault::None: return "none";
  }
  return "none";
}

void drawDisplays() {
  char line[24];
  foodDisplay.clearBuffer();
  foodDisplay.drawStr(0, 12, "PAKAN - LOAD CELL");
  const BowlWeight food = foodScale.weight();
  const float grams = food.grams;
  if (isfinite(grams)) {
    snprintf(line, sizeof(line), "Berat %.1f g", grams);
    foodDisplay.drawStr(0, 28, line);
  } else if (food.status == ScaleStatus::Offline) {
    foodDisplay.drawStr(0, 28, "HX711 menunggu");
  } else {
    foodDisplay.drawStr(0, 28, food.status == ScaleStatus::Range ? "Periksa beban" : "TARE/CAL FOOD");
  }
  foodDisplay.drawStr(0, 43, motorRunning ? "MOTOR BERPUTAR" : feedCycle.active() ? "CEK BERAT" :
                     !armed ? "MOTOR DISARM" : isfinite(grams) ? "SIAP BERI PAKAN" : "CEK TIMBANGAN");
  foodDisplay.drawStr(0, 59, apiReady ? "API PawSense siap" : WiFi.isConnected() ? "WiFi tersambung" : "WiFi offline");
  foodDisplay.sendBuffer();

  const TankState water = tankState();
  const PumpState pump = pumpState();
  const uint32_t now = millis();
  waterDisplay.clearBuffer();
  waterDisplay.drawStr(0, 12, "AIR - MANGKUK");
  const BowlWeight bowl = waterScale.weight();
  const float ml = bowl.grams;
  if (isfinite(ml)) {
    snprintf(line, sizeof(line), "Air %.1f mL", ml);
    waterDisplay.drawStr(0, 27, line);
  } else if (bowl.status == ScaleStatus::Offline) {
    waterDisplay.drawStr(0, 27, "HX711 menunggu");
  } else {
    waterDisplay.drawStr(0, 27, bowl.status == ScaleStatus::Range ? "Periksa beban" : "TARE/CAL WATER");
  }
  const float percent = water.percent(now);
  const float cm = water.distance(now);
  if (isfinite(percent)) snprintf(line, sizeof(line), "Tangki %.0f%% %.1fcm", percent, cm);
  else if (isfinite(cm)) snprintf(line, sizeof(line), "Jarak %.1f cm", cm);
  else snprintf(line, sizeof(line), "Cek ultrasonik");
  waterDisplay.drawStr(0, 43, line);
  const char *pumpLine = "Pompa berhenti";
  if (pump.on) pumpLine = "Pompa mengisi";
  else if (pump.mode == PumpMode::Auto) pumpLine = "Pompa auto siap";
  else if (pump.fault == PumpFault::Tank) pumpLine = "Pompa: cek tangki";
  else if (pump.fault == PumpFault::Timeout) pumpLine = "Batas waktu pompa";
  waterDisplay.drawStr(0, 59, pumpLine);
  waterDisplay.sendBuffer();
}

void readTank() {
  digitalWrite(TANK_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TANK_TRIG, LOW);
  const unsigned long pulse = pulseIn(TANK_ECHO, HIGH, 25000);
  const uint32_t now = millis();
  portENTER_CRITICAL(&waterMux);
  if (pulse >= 117) {
    waterTank.distanceCm = pulse * 0.01715f;
    waterTank.observedAt = now;
  } else if (!isfinite(waterTank.distance(now))) {
    waterTank.distanceCm = NAN;
  }
  portEXIT_CRITICAL(&waterMux);
}

void sampleScales() {
  foodScale.sample();
  waterScale.sample();
}

void sensorTask(void *) {
  uint32_t lastPing = millis() - SAMPLE_INTERVAL_MS;
  for (;;) {
    if (millis() - lastPing >= SAMPLE_INTERVAL_MS) {
      readTank();
      lastPing = millis();
    }
    servicePump();
    sampleScales();
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

bool saveTankCalibration(const TankCalibration &calibration) {
  if (!prefsReady || prefs.putBytes("tank", &calibration, sizeof(calibration)) != sizeof(calibration)) return false;
  portENTER_CRITICAL(&waterMux);
  waterTank.calibration = calibration;
  portEXIT_CRITICAL(&waterMux);
  lastTelemetry = 0;
  return true;
}

bool saveTankPoint(bool empty, bool fromWeb) {
  const TankState water = tankState();
  const float cm = water.distance(millis());
  if (!isfinite(cm)) {
    Serial.println("Tunggu pembacaan ECHO yang valid.");
    return false;
  }
  TankCalibration next = water.calibration;
  if (empty) {
    next.emptyCm = cm;
    if (fromWeb) next.fullCm = 0;
  } else {
    if (fromWeb && next.emptyCm < 2.0f) return false;
    next.fullCm = cm;
  }
  if (next.emptyCm > 0 && next.fullCm > 0 && next.emptyCm - next.fullCm < 2.0f) {
    Serial.println("Jarak kosong harus minimal 2 cm lebih jauh dari jarak penuh. RESET TANK untuk mengulang.");
    return false;
  }
  const bool saved = saveTankCalibration(next);
  Serial.printf("Titik %s %.1f cm (%s).\n", empty ? "kosong" : "penuh", cm,
                saved ? "tersimpan" : "gagal disimpan");
  drawDisplays();
  return saved;
}

bool saveScalePoint(bool isWater, float referenceGrams, bool fromWeb) {
  BowlScale &scale = isWater ? waterScale : foodScale;
  const char *label = isWater ? "WATER" : "FOOD";
  const char *key = isWater ? "water-cal" : "food-cal";
  const ScaleReading reading = scale.snapshot();
  if (!reading.fresh(millis()) || !isfinite(reading.latest)) {
    Serial.printf("Tunggu pembacaan HX711 %s yang valid.\n", label);
    return false;
  }
  Calibration next = scale.cal;
  const bool tare = referenceGrams == 0;
  if (tare) {
    next.zero = reading.raw;
    if (fromWeb) next.countsPerGram = 0;
  } else {
    if (!isfinite(next.zero)) {
      Serial.printf("Kosongkan mangkuk dan kirim TARE %s sebelum CAL %s.\n", label, label);
      return false;
    }
    next.countsPerGram = (reading.raw - next.zero) / referenceGrams;
    if (!isfinite(next.countsPerGram) || fabsf(next.countsPerGram) < 1.0f) {
      Serial.printf("Tunggu beban acuan stabil, lalu ulangi CAL %s.\n", label);
      return false;
    }
  }
  const bool saved = prefsReady && prefs.putBytes(key, &next, sizeof(next)) == sizeof(next);
  if (saved) {
    scale.cal = next;
    lastTelemetry = 0;
  }
  Serial.printf("%s %s (%s).\n", label, tare ? "titik nol ditetapkan" : "kalibrasi selesai",
                saved ? "tersimpan" : "gagal disimpan");
  drawDisplays();
  return saved;
}

bool applyCalibration(JsonObjectConst command) {
  if (feedCycle.active() || pumpState().mode != PumpMode::Off) return false;
  const char *point = command["point"] | "";
  if (strcmp(point, "tank_empty") == 0) return saveTankPoint(true, true);
  if (strcmp(point, "tank_full") == 0) return saveTankPoint(false, true);
  if (strcmp(point, "food_zero") == 0) return saveScalePoint(false, 0, true);
  if (strcmp(point, "water_zero") == 0) return saveScalePoint(true, 0, true);
  const float grams = command["grams"] | NAN;
  if (!isfinite(grams) || grams < 1.0f || grams > MAX_SCALE_G) return false;
  if (strcmp(point, "food_reference") == 0) return saveScalePoint(false, grams, true);
  if (strcmp(point, "water_reference") == 0) return saveScalePoint(true, grams, true);
  return false;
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
      const bool connected = WiFi.isConnected();
      const TankState water = tankState();
      const PumpState pump = pumpState();
      const uint32_t now = millis();
      Serial.printf("WiFi=%s NTP=%s API=%s jarak=%.1f cm tangki=%.1f%% motor=%s\n",
                    connected ? "tersambung" : "offline", clockReady() ? "siap" : "menunggu",
                    apiReady ? "siap" : "menunggu", water.distance(now), water.percent(now),
                    motorRunning ? "berputar" : armed ? "siap" : "disarm");
      const BowlWeight food = foodScale.weight();
      Serial.printf("HX711 FOOD=%s pakan=%.1f g\n", scaleStatusName(food.status), food.grams);
      Serial.printf("Pakan live=%s | takaran terakhir=%.1f g | keadaan=%s\n",
                    armed && food.status == ScaleStatus::Ready ? "siap" : "menunggu",
                    feedCycle.measuredG, feedCycle.active() ? "berjalan" : feedFaultName(lastFeedFault));
      const BowlWeight bowl = waterScale.weight();
      Serial.printf("HX711 WATER=%s mangkuk=%.1f mL\n", scaleStatusName(bowl.status), bowl.grams);
      Serial.printf("Pompa=%s mode=%s pelampung=%s gangguan=%s\n", pump.on ? "aktif" : "berhenti",
                    pumpModeName(pump.mode), !BOWL_FLOAT_CONNECTED ? "belum dipasang" : pump.bowlLow ? "rendah" : "batas/terbuka",
                    pump.fault == PumpFault::None ? "-" : pumpFaultName(pump.fault));
      if (connected) Serial.printf("RSSI %ld dBm\n", static_cast<long>(WiFi.RSSI()));
      if (lastTelemetryOk) {
        Serial.printf("Telemetri HTTP 200 terakhir %lu detik lalu.\n",
                      static_cast<unsigned long>((millis() - lastTelemetryOk) / 1000));
      } else {
        Serial.println("Belum ada Telemetri HTTP 200 sejak ESP32 dinyalakan.");
      }
      if (clockReady()) {
        const tm local = wibTime(time(nullptr));
        Serial.printf("Jam %02d:%02d:%02d WIB | jadwal %u aktif | sinkron %s\n",
                      local.tm_hour, local.tm_min, local.tm_sec, static_cast<unsigned>(schedulePlan.count),
                      scheduleReady ? "siap" : "menunggu");
      }
    } else if (serialLine == "DISARM") {
      armed = false;
      localMotorRequested = false;
      setPumpMode(PumpMode::Off);
      Serial.println("Motor dan pompa dinonaktifkan.");
    } else if (serialLine == "PUMP OFF") {
      setPumpMode(PumpMode::Off);
      Serial.println("Pompa berhenti.");
    } else if (feedCycle.active()) {
      Serial.println("Tunggu proses motor selesai atau ketik DISARM.");
    } else if (serialLine == "ARM") {
      armed = prefsReady;
      Serial.println(armed ? "Motor diizinkan. Porsi live memakai timbangan pakan terkalibrasi." :
                     "Penyimpanan tidak siap. Motor tetap nonaktif.");
    } else if (serialLine == "TEST MOTOR") {
      localMotorRequested = armed;
      if (!armed) Serial.println("Ketik ARM untuk mengizinkan uji motor.");
    } else if (serialLine == "PUMP ON") {
      Serial.println(setPumpMode(PumpMode::Manual) ? "Pompa isi manual hingga 3 detik." :
                     "Pompa belum bisa mulai. Periksa tangki dan pelampung.");
    } else if (serialLine == "PUMP AUTO") {
      Serial.println(setPumpMode(PumpMode::Auto) ? "Mode isi otomatis aktif." :
                     "Mode otomatis menunggu pelampung atau pompa berhenti.");
    } else if (serialLine == "TARE FOOD" || serialLine == "TARE WATER") {
      saveScalePoint(serialLine == "TARE WATER", 0, false);
    } else if (serialLine.startsWith("CAL FOOD ") || serialLine.startsWith("CAL WATER ")) {
      const bool isWater = serialLine.startsWith("CAL WATER ");
      const char *value = serialLine.c_str() + (isWater ? strlen("CAL WATER ") : strlen("CAL FOOD "));
      char *end = nullptr;
      const float grams = strtof(value, &end);
      if (end == value || *end || !isfinite(grams) || grams < 1.0f || grams > MAX_SCALE_G) {
        Serial.println("Berat acuan 1 sampai 5000 g. Contoh CAL FOOD 100 atau CAL WATER 100.");
      } else {
        saveScalePoint(isWater, grams, false);
      }
    } else if (serialLine == "TANK EMPTY" || serialLine == "TANK FULL") {
      saveTankPoint(serialLine == "TANK EMPTY", false);
    } else if (serialLine == "RESET TANK") {
      const bool saved = saveTankCalibration({});
      Serial.println(saved ? "Kalibrasi tangki dihapus." : "Kalibrasi tangki gagal dihapus.");
      drawDisplays();
    } else if (serialLine.length()) {
      Serial.println("STATUS | TARE FOOD | CAL FOOD <gram> | TARE WATER | CAL WATER <gram> | TANK EMPTY | TANK FULL | RESET TANK | ARM | TEST MOTOR | DISARM");
      Serial.println("PUMP ON | PUMP OFF | PUMP AUTO");
    }
    serialLine = "";
  }
}

void beginFeeding(FeedSource source, uint8_t grams) {
  feedSource = source;
  lastFeedFault = FeedFault::None;
  feedCycle.start(grams, millis());
  Serial.printf("Pakan live | target %u g | menunggu timbangan stabil.\n", static_cast<unsigned>(grams));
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

void closeApiClient() {
  if (!apiClient) return;
  esp_http_client_cleanup(apiClient);
  apiClient = nullptr;
}

esp_err_t openApiClient() {
  esp_http_client_config_t config{};
  config.url = BASE_URL;
  config.timeout_ms = 4000;
  config.disable_auto_redirect = true;
  config.keep_alive_enable = true;
  config.event_handler = readHttp;
  config.user_data = &apiReply;
  if (ROOT_CA[0]) {
    config.cert_pem = ROOT_CA;
  } else {
#if defined(CONFIG_MBEDTLS_CERTIFICATE_BUNDLE) && CONFIG_MBEDTLS_CERTIFICATE_BUNDLE
    config.crt_bundle_attach = esp_crt_bundle_attach;
#else
    Serial.println("HTTPS perlu bundle sertifikat ESP32 atau ROOT_CA.");
    return ESP_ERR_NOT_SUPPORTED;
#endif
  }

  apiClient = esp_http_client_init(&config);
  if (!apiClient) return ESP_ERR_NO_MEM;
  const String bearer = String("Bearer ") + DEVICE_TOKEN;
  return esp_http_client_set_header(apiClient, "Authorization", bearer.c_str());
}

int requestApi(const char *path, esp_http_client_method_t method,
               const JsonDocument *document = nullptr, String *response = nullptr) {
  const String url = String(BASE_URL) + path;
  String body;
  if (document) serializeJson(*document, body);

  esp_err_t result = apiClient ? ESP_OK : openApiClient();
  if (result == ESP_OK) result = esp_http_client_set_url(apiClient, url.c_str());
  if (result == ESP_OK) result = esp_http_client_set_method(apiClient, method);
  if (result == ESP_OK && document) {
    result = esp_http_client_set_header(apiClient, "Content-Type", "application/json");
    if (result == ESP_OK) result = esp_http_client_set_post_field(apiClient, body.c_str(), body.length());
  }

  int socketError = 0;
  esp_err_t tlsError = ESP_OK;
  if (result == ESP_OK) {
    apiReply = {response};
    result = esp_http_client_perform(apiClient);
    apiReply.body = nullptr;
    if (result != ESP_OK) {
      socketError = esp_http_client_get_errno(apiClient);
      tlsError = esp_http_client_get_and_clear_last_tls_error(apiClient, nullptr, nullptr);
    }
  }
  if (result != ESP_OK) {
    closeApiClient();
    apiReady = false;
    lastApiFailure = millis();
    apiRetryDelay = apiRetryDelay == 0 ? API_RETRY_MIN_MS : min(API_RETRY_MAX_MS, apiRetryDelay * 2);
    Serial.printf("HTTPS %s: %s | socket=%d TLS=%s | RSSI %ld dBm | coba lagi %lu ms\n",
                  path, esp_err_to_name(result), socketError, esp_err_to_name(tlsError),
                  static_cast<long>(WiFi.RSSI()), static_cast<unsigned long>(apiRetryDelay));
    return -1;
  }

  // Clear the borrowed JSON body and its Content-Type before reusing the client.
  if (document) esp_http_client_set_post_field(apiClient, nullptr, 0);
  apiRetryDelay = 0;
  if (apiReply.overflow) {
    Serial.printf("Respons HTTPS %s melebihi buffer.\n", path);
    return -1;
  }
  const int status = esp_http_client_get_status_code(apiClient);
  if (status == 200) apiReady = true;
  return status;
}

void sendTelemetry(const TankState &water, const PumpState &pump) {
  char timestamp[25];
  timeval observed{};
  gettimeofday(&observed, nullptr);
  formatUtc(observed.tv_sec, timestamp, static_cast<unsigned>(observed.tv_usec / 1000));
  JsonDocument doc;
  doc["observedAt"] = timestamp;
  const BowlWeight food = foodScale.weight();
  const float grams = food.grams;
  const uint32_t now = millis();
  const float percent = water.percent(now);
  const float cm = water.distance(now);
  doc["foodG"] = isfinite(grams) ? grams : 0.0f;
  // For plain water at room temperature, approximate 1 gram as 1 mL.
  const BowlWeight bowl = waterScale.weight();
  const float ml = bowl.grams;
  doc["waterScale"] = scaleStatusName(bowl.status);
  if (isfinite(ml)) doc["waterMl"] = ml;
  else doc["waterMl"] = nullptr;
  if (isfinite(percent)) doc["waterLevel"] = percent;
  else doc["waterLevel"] = nullptr;
  if (isfinite(cm)) doc["waterDistanceCm"] = cm;
  if (prefsReady) {
    JsonObject calibration = doc["calibration"].to<JsonObject>();
    calibration["foodZero"] = isfinite(foodScale.cal.zero);
    calibration["waterZero"] = isfinite(waterScale.cal.zero);
    calibration["tankEmpty"] = water.calibration.emptyCm >= 2.0f;
  }
  doc["pumpOn"] = pump.on;
  JsonObject control = doc["pumpControl"].to<JsonObject>();
  control["mode"] = pumpModeName(pump.mode);
  control["autoAvailable"] = sensorTaskReady && BOWL_FLOAT_CONNECTED;
  if (pump.fault != PumpFault::None) control["fault"] = pumpFaultName(pump.fault);
  JsonObject feed = doc["feedControl"].to<JsonObject>();
  feed["armed"] = armed;
  feed["scale"] = scaleStatusName(food.status);
  if (lastFeedFault != FeedFault::None) feed["fault"] = feedFaultName(lastFeedFault);
  doc["auger"] = feedCycle.active() ? "feeding" : "idle";
  const int32_t rssi = WiFi.RSSI();
  if (rssi >= -120 && rssi <= 0) doc["rssi"] = rssi;
  const int status = requestApi("/api/device/telemetry", HTTP_METHOD_POST, &doc);
  if (status == 200) lastTelemetryOk = millis();
  Serial.printf("Telemetri HTTP %d | pakan %.1f g | air %.1f mL | tangki %.1f%% | pompa=%s\n", status, grams, ml, percent,
                pump.on ? "aktif" : "berhenti");
}

bool saveReceipt() {
  return prefsReady && prefs.putBytes("feed-receipt", &receipt, sizeof(receipt)) == sizeof(receipt);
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
  const int status = requestApi("/api/device/commands?calibrate=1", HTTP_METHOD_POST, nullptr, &response);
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
  receipt.dispensedG = NAN;
  const char *kind = command["kind"] | "";
  const int grams = command["grams"] | 0;
  const bool feed = armed && strcmp(kind, "feed") == 0 && grams >= MIN_PORTION_G && grams <= MAX_PORTION_G;
  const bool pump = strcmp(kind, "pump") == 0 && command["enabled"].is<bool>();
  const bool automatic = strcmp(kind, "pump_auto") == 0;
  const bool calibrate = strcmp(kind, "calibrate") == 0;
  if ((feed || pump || automatic || calibrate) && commandIsCurrent(command["expiresAt"] | "")) {
    const bool stop = pump && !command["enabled"].as<bool>();
    receipt.result = Result::Pending;
    if (stop || saveReceipt()) {
      if (feed) {
        beginFeeding(FeedSource::Command, grams);
        return;
      }
      if (calibrate) {
        receipt.result = applyCalibration(command) ? Result::Completed : Result::Failed;
      } else {
        const PumpMode mode = stop ? PumpMode::Off : automatic ? PumpMode::Auto : PumpMode::Manual;
        receipt.result = setPumpMode(mode) ? Result::PumpCompleted : Result::Failed;
        Serial.printf("Perintah pompa %s | %s\n", pumpModeName(mode), receipt.result == Result::PumpCompleted ? "diterapkan" : "cek tangki dan pelampung");
      }
    } else {
      Serial.println("ID perintah gagal disimpan.");
      receipt.result = Result::Failed;
    }
  } else {
    Serial.println("Perintah kedaluwarsa atau perangkat belum siap menjalankannya.");
  }
  saveReceipt();
  ackPending = true;
}

void sendAck() {
  const bool feedCompleted = receipt.result == Result::Completed;
  const bool completed = feedCompleted || receipt.result == Result::PumpCompleted;
  JsonDocument doc;
  doc["id"] = receipt.id;
  doc["status"] = completed ? "completed" : "failed";
  if (isfinite(receipt.dispensedG)) doc["dispensedG"] = receipt.dispensedG;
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
    const int grams = entry["grams"] | 0;
    int hour = 0, minute = 0;
    if (plan.count == MAX_SCHEDULES || strlen(id) != 36 || strlen(hhmm) != 5 ||
        sscanf(hhmm, "%2d:%2d", &hour, &minute) != 2 || hour < 0 || hour > 23 || minute < 0 || minute > 59 ||
        grams < MIN_PORTION_G || grams > MAX_PORTION_G) {
      return false;
    }
    FeedSchedule &schedule = plan.entries[plan.count++];
    strlcpy(schedule.id, id, sizeof(schedule.id));
    schedule.minute = hour * 60 + minute;
    schedule.grams = grams;
  }
  return true;
}

void syncSchedules() {
  String response;
  const bool wasReady = scheduleReady;
  const int status = requestApi("/api/device/schedules?feed=weighed", HTTP_METHOD_GET, nullptr, &response);
  if (!wasReady || status != 200) Serial.printf("Sinkron jadwal PawSense: HTTP %d\n", status);
  if (status != 200) {
    scheduleReady = false;
    return;
  }
  SchedulePlan incoming{};
  scheduleReady = readSchedulePlan(response, incoming);
  if (!scheduleReady) {
    Serial.println("Daftar jadwal tidak valid. Periksa respons API dan batas 24 jadwal aktif.");
    return;
  }
  bool changed = !wasReady || incoming.count != schedulePlan.count;
  for (uint8_t i = 0; i < incoming.count && !changed; ++i) {
    changed = incoming.entries[i].minute != schedulePlan.entries[i].minute ||
      incoming.entries[i].grams != schedulePlan.entries[i].grams ||
      strcmp(incoming.entries[i].id, schedulePlan.entries[i].id) != 0;
  }
  schedulePlan = incoming;
  if (changed) Serial.printf("Jadwal tersinkron: %u aktif (WIB).\n", static_cast<unsigned>(schedulePlan.count));
}

bool saveScheduleLog() {
  return prefsReady && prefs.putBytes("feed-log", &scheduleLog, sizeof(scheduleLog)) == sizeof(scheduleLog);
}

ScheduledRun *pendingScheduledEvent() {
  for (uint8_t i = 0; i < scheduleLog.count; ++i) {
    ScheduledRun &run = scheduleLog.runs[i];
    if (run.result == ScheduledResult::Completed || run.result == ScheduledResult::Failed) return &run;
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

void runScheduledFeed() {
  if (!armed || !scheduleReady || !schedulePlan.count || !foodScale.calibrated()) return;
  const time_t now = time(nullptr);
  const tm local = wibTime(now);
  const int date = (local.tm_year + 1900) * 10000 + (local.tm_mon + 1) * 100 + local.tm_mday;
  if (date < scheduleLog.date) return;
  if (date != scheduleLog.date) {
    if (pendingScheduledEvent()) return;
    scheduleLog = ScheduleLog();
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
    run.dispensedG = NAN;
    if (!saveScheduleLog()) {
      --scheduleLog.count;
      armed = false;
      Serial.println("Catatan jadwal gagal disimpan. Motor DISARM.");
      return;
    }
    Serial.printf("Jadwal %02d:%02d WIB | %u g.\n", local.tm_hour, local.tm_min, static_cast<unsigned>(schedule.grams));
    activeScheduleIndex = scheduleLog.count - 1;
    beginFeeding(FeedSource::Schedule, schedule.grams);
    return;
  }
}

bool reportScheduledEvent() {
  ScheduledRun *run = pendingScheduledEvent();
  if (!run || millis() - lastScheduleReport < 2500) return false;
  char timestamp[25];
  formatUtc(run->at, timestamp);
  JsonDocument doc;
  doc["id"] = run->eventId;
  doc["kind"] = run->result == ScheduledResult::Completed ? "scheduled_feed" : "jam";
  doc["observedAt"] = timestamp;
  if (isfinite(run->dispensedG)) doc["dispensedG"] = run->dispensedG;
  const int status = requestApi("/api/device/events", HTTP_METHOD_POST, &doc);
  lastScheduleReport = millis();
  Serial.printf("Konfirmasi jadwal HTTP %d\n", status);
  if (status == 200) {
    run->result = ScheduledResult::Reported;
    saveScheduleLog();
  }
  return true;
}

void serviceDispenser() {
  if (feedSource == FeedSource::None) return;
  const ScaleReading reading = foodScale.snapshot();
  if (feedCycle.tick(millis(), armed, foodScale.gramsFrom(reading.latest), reading.sampledAt)) {
    motorRunning = true;
    stepIndex = (stepIndex + 1) % sizeof(FULL_STEP_PHASES);
    for (size_t pin = 0; pin < sizeof(MOTOR_PINS); ++pin) {
      digitalWrite(MOTOR_PINS[pin], (FULL_STEP_PHASES[stepIndex] >> pin) & 1);
    }
  }
  if (!feedCycle.turning() && motorRunning) {
    for (uint8_t pin : MOTOR_PINS) digitalWrite(pin, LOW);
    motorRunning = false;
  }
  if (!feedCycle.done()) return;
  const bool success = feedCycle.succeeded();
  if (feedSource == FeedSource::MotorTest) {
    Serial.printf("Uji motor %s | %lu full-step.\n", success ? "selesai" : "berhenti",
                  static_cast<unsigned long>(feedCycle.steps));
  } else {
    lastFeedFault = feedCycle.fault;
    Serial.printf("Pakan %s | %.1f g terukur | %lu full-step | %s.\n",
                  success ? "selesai" : "berhenti", feedCycle.measuredG,
                  static_cast<unsigned long>(feedCycle.steps), feedFaultName(lastFeedFault));
    if (feedSource == FeedSource::Command) {
      receipt.result = success ? Result::Completed : Result::Failed;
      receipt.dispensedG = feedCycle.measuredG;
      ackPending = true;
      if (!saveReceipt()) Serial.println("Konfirmasi perintah tersimpan hingga restart.");
    } else {
      ScheduledRun &run = scheduleLog.runs[activeScheduleIndex];
      run.result = success ? ScheduledResult::Completed : ScheduledResult::Failed;
      run.dispensedG = feedCycle.measuredG;
      if (!saveScheduleLog()) Serial.println("Konfirmasi jadwal tersimpan hingga restart.");
    }
  }
  feedSource = FeedSource::None;
  lastTelemetry = 0;
  drawDisplays();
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
    closeApiClient();
    apiReady = false;
    scheduleReady = false;
    apiRetryDelay = 0;
    lastScheduleSync = 0;
    lastTelemetry = 0;
    if (!feedCycle.active() && WIFI_SSID[0] && millis() - lastWifiAttempt >= WIFI_RETRY_MS) {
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

  const bool scheduleDue = !lastScheduleSync || millis() - lastScheduleSync >= SCHEDULE_SYNC_MS;
  const uint32_t now = millis();
  if (now - lastApiFailure < apiRetryDelay) return;

  // Send a fresh reading first, including on the first retry after a transport error.
  const PumpState pump = pumpState();
  if (pump.revision != lastPumpRevision || !lastTelemetry || now - lastTelemetry >= TELEMETRY_INTERVAL_MS || apiRetryDelay) {
    sendTelemetry(tankState(), pump);
    lastPumpRevision = pump.revision;
    lastTelemetry = millis();
    return;
  }
  if (feedCycle.active()) return;
  if (scheduleDue && !pump.on) {
    syncSchedules();
    lastScheduleSync = millis();
    return;
  }
  if (!apiReady) return;

  if (ackPending && now - lastAck >= 1500) {
    sendAck();
    lastAck = millis();
    return;
  }
  if (reportScheduledEvent()) return;
  if (!ackPending && !pump.on) {
    runScheduledFeed();
    if (feedCycle.active()) return;
  }
  if (!ackPending && now - lastCommandPoll >= (pump.on ? 500 : 3000)) {
    pollCommand();
    lastCommandPoll = millis();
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
  gpio_set_level(static_cast<gpio_num_t>(PUMP_PIN), PUMP_OFF_LEVEL);
  pinMode(PUMP_PIN, OUTPUT);
  if (BOWL_FLOAT_CONNECTED) pinMode(BOWL_FLOAT_PIN, INPUT_PULLUP);
  foodScale.sensor.begin(FOOD_DT, FOOD_SCK, true, false);
  waterScale.sensor.begin(WATER_DT, WATER_SCK, true, false);

  prefsReady = prefs.begin("pawsense-uji", false);
  if (prefsReady) {
    if (prefs.getBytesLength("tank") == sizeof(TankCalibration)) {
      prefs.getBytes("tank", &waterTank.calibration, sizeof(TankCalibration));
    }
    if (prefs.getBytesLength("food-cal") == sizeof(Calibration)) prefs.getBytes("food-cal", &foodScale.cal, sizeof(Calibration));
    if (prefs.getBytesLength("water-cal") == sizeof(Calibration)) prefs.getBytes("water-cal", &waterScale.cal, sizeof(Calibration));
    if (prefs.getBytesLength("feed-log") == sizeof(scheduleLog)) {
      prefs.getBytes("feed-log", &scheduleLog, sizeof(scheduleLog));
    } else if (prefs.getBytesLength("schedule-log") == sizeof(LegacyScheduleLog)) {
      LegacyScheduleLog legacy{};
      prefs.getBytes("schedule-log", &legacy, sizeof(legacy));
      if (legacy.count <= MAX_SCHEDULES) {
        scheduleLog.date = legacy.date;
        scheduleLog.count = legacy.count;
        for (uint8_t i = 0; i < legacy.count; ++i) {
          static_cast<LegacyScheduledRun &>(scheduleLog.runs[i]) = legacy.runs[i];
          // Preserve the prior reporting ID without replaying the actuator.
          scheduleLog.runs[i].dispensedG = 0.0f;
        }
      }
    }
    if (scheduleLog.count > MAX_SCHEDULES) scheduleLog = ScheduleLog();
    for (uint8_t i = 0; i < scheduleLog.count; ++i) {
      scheduleLog.runs[i].scheduleId[36] = '\0';
      scheduleLog.runs[i].eventId[36] = '\0';
    }
    if (prefs.getBytesLength("feed-receipt") == sizeof(receipt)) {
      prefs.getBytes("feed-receipt", &receipt, sizeof(receipt));
    } else if (prefs.getBytesLength("receipt") == sizeof(LegacyReceipt)) {
      prefs.getBytes("receipt", static_cast<LegacyReceipt *>(&receipt), sizeof(LegacyReceipt));
      if (receipt.result == Result::Completed) receipt.dispensedG = 0.0f;
    }
    receipt.id[36] = '\0';
    ackPending = strlen(receipt.id) == 36;
    if (receipt.result == Result::Pending) {
      receipt.result = Result::Failed;
      saveReceipt();
    }
  }
  // Enable normal operation at boot. FeedCycle checks a stable baseline before any live movement.
  armed = prefsReady;

  foodDisplay.setI2CAddress(0x3C << 1);
  waterDisplay.setI2CAddress(0x3C << 1);
  foodDisplay.begin();
  waterDisplay.begin();
  foodDisplay.setFont(u8g2_font_6x12_tf);
  waterDisplay.setFont(u8g2_font_6x12_tf);
  // Keep the ultrasonic echo wait off the motor's loop core on the ESP32 DevKit.
  const BaseType_t sensorCore = portNUM_PROCESSORS > 1 && ARDUINO_RUNNING_CORE == 0 ? 1 : 0;
  sensorTaskReady = xTaskCreatePinnedToCore(sensorTask, "pawsense-sensors", 4096, nullptr, 2,
                                          nullptr, sensorCore) == pdPASS;
  if (!sensorTaskReady) Serial.println("Tugas sensor gagal dimulai. Pompa dinonaktifkan.");
  drawDisplays();

  Serial.printf("PawSense Live | porsi HX711 pakan + air | pompa air | chip %s | ketik STATUS.\n",
                ESP.getChipModel());
  if (strlen(DEVICE_TOKEN) < 24) Serial.println("Isi DEVICE_TOKEN untuk API PawSense.");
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
  readSerial();
  if (localMotorRequested) {
    localMotorRequested = false;
    if (armed) {
      Serial.printf("Uji motor lokal | %u full-step, sekitar satu putaran poros.\n",
                    static_cast<unsigned>(FeedCycle::StepsPerTurn));
      feedSource = FeedSource::MotorTest;
      feedCycle.startMotorTest(millis());
    }
  }
  serviceDispenser();
  if (feedCycle.turning()) {
    delay(1);
    return;
  }
  if (!sensorTaskReady) sampleScales();
  if (millis() - lastDisplay >= SAMPLE_INTERVAL_MS) {
    if (!sensorTaskReady) readTank();
    drawDisplays();
    lastDisplay = millis();
  }
  serviceNetwork();
  delay(5);
}
