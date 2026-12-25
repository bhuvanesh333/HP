#pragma once

// ESP32 Arduino core 3+. Upper pair followed by lower pair.
namespace Lips {
constexpr uint8_t pins[] = {14, 25, 26, 27};
constexpr uint8_t count = sizeof(pins) / sizeof(pins[0]);
int angles[count][2];
unsigned mask = 0;
bool testing = false;
bool reactive = false;
float opening = 0;
uint32_t received = 0;

void level(int percent) {
  if (!reactive || percent < 0 || percent > 100) return;
  opening = percent / 100.0f;
  received = millis();
}
uint32_t started = 0;
uint32_t cycle = 700;
uint32_t lastFrame = 0;
float phase = 0;

// One normalized trajectory drives both lips, including reversed endpoints.
struct SpeechSwing {
  float position = 0, from = 0, target = 0;
  uint32_t elapsed = 0, duration = 0;
  bool active = false;

  void advance(bool speaking, uint32_t dt, uint32_t cycleMs) {
    // Only a change of speaking state interrupts a stroke. A repeated
    // talking=1 heartbeat must not restart it.
    if (speaking != active || (speaking && elapsed >= duration)) {
      active = speaking;
      from = position;
      elapsed = 0;
      if (speaking) {
        // Allow consecutive steps in the same direction, not just open-close pairs.
        int previous = (int)(from * 100 + 0.5f);
        int lower = previous >= 18 ? previous - 17 : 0;
        int upper = previous <= 82 ? 83 - previous : 0;
        int pick = random(0, lower + upper);
        target = (pick < lower ? pick : previous + 18 + pick - lower) / 100.0f;
        duration = cycleMs * random(25, 57) / 100;
      } else {
        target = 0;
        duration = cycleMs / 3;
      }
    }
    if (elapsed >= duration) return;
    elapsed += dt > 50 ? 50 : dt;
    if (elapsed >= duration) {
      position = target;
      return;
    }
    float t = elapsed / (float)duration;
    position = from + (target - from) * t * t * (3 - 2 * t);
  }
};
SpeechSwing swing;

void release() {
  for (int i = 0; i < count; ++i) {
    if (mask & (1U << i)) ledcDetach(pins[i]);
  }
  mask = 0;
  reactive = false;
  opening = 0;
  testing = false;
  phase = 0;
  swing = SpeechSwing{};
  for (auto pin : pins) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
}

void draw() {
  // A common phase keeps all four outputs synchronised, including reversed ranges.
  float fraction = phase < 0.5f ? phase * 2 : 2 - phase * 2;
  fraction = fraction * fraction * (3 - 2 * fraction);
  if (reactive) fraction = opening;
  else if (!testing) fraction = swing.position;
  for (int i = 0; i < count; ++i) {
    if (!(mask & (1U << i))) continue;
    float degrees = angles[i][0] + fraction * (angles[i][1] - angles[i][0]);
    float pulse = 500 + degrees * (2000.0f / 180.0f);
    ledcWrite(pins[i], (uint32_t)(pulse * 16384 / 20000 + 0.5f));
  }
}

void update(bool speaking) {
  if (!mask) return;
  uint32_t now = millis();
  uint32_t dt = now - lastFrame;
  if (dt < 20) return;
  lastFrame = now;
  if (reactive) {
    if (!speaking || now - received > 300) opening = 0;
    draw();
    return;
  }
  if (testing) {
    uint32_t elapsed = now - started;
    // Hold the exact endpoint even when loop timing skips the midpoint.
    constexpr uint32_t settle = 200, dwell = 1000;
    if (elapsed >= cycle + dwell + 2 * settle) { release(); return; }
    uint32_t travel = elapsed < settle ? 0 : elapsed - settle;
    if (travel < cycle / 2) phase = travel / (float)cycle;
    else if (travel < cycle / 2 + dwell) phase = 0.5f;
    else if (travel < cycle + dwell) phase = (travel - dwell) / (float)cycle;
    else phase = 0;
    draw();
    return;
  }
  if (!speaking && !swing.active && swing.position == 0) return;
  swing.advance(speaking, dt, cycle);
  draw();
}

void configure(const String &frame, WebSocketsClient &ws) {
  unsigned long revision;
  int mode, duration, end = 0;
  release();
  int parsed = sscanf(frame.c_str(), "lips:%lu,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d%n",
    &revision, &mode, &duration, &angles[0][0], &angles[0][1],
    &angles[1][0], &angles[1][1], &angles[2][0], &angles[2][1],
    &angles[3][0], &angles[3][1], &end);
  bool valid = parsed == 11 && end == (int)frame.length() &&
               mode >= 0 && mode <= 7 && duration >= 300 && duration <= 3000;
  for (auto &pair : angles) {
    for (int angle : pair) if (angle < 0 || angle > 180) valid = false;
  }
  if (!valid) {
    ws.sendTXT("lips:error");
    return;
  }
  if (mode) {
    reactive = mode == 7;
    testing = mode >= 2 && !reactive;
    cycle = duration;
    for (int i = 0; i < count; ++i) {
      if (testing && mode >= 3 && i != mode - 3) continue;
      if (!ledcAttach(pins[i], 50, 14)) {
        release();
        ws.sendTXT("lips:error");
        return;
      }
      mask |= 1U << i;
    }
    started = lastFrame = millis();
    draw();
  }
  String ack = String("lips:ack:") + revision;
  ws.sendTXT(ack);
}
}
