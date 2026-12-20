#pragma once

#include <math.h>
#include <stdint.h>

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
