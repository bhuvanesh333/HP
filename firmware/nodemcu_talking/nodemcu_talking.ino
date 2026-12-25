#if defined(ESP8266)
#include <ESP8266WiFi.h>
#elif defined(ESP32)
#include <WiFi.h>
#else
#error "Select an ESP8266 NodeMCU or ESP32 board."
#endif
#include <WebSocketsClient.h>
#include "config.h"
#if defined(ESP32)
#include "lips.h"
#endif

WebSocketsClient channel;
bool online = false;
unsigned long lastHeartbeat = 0;
unsigned long lastSuccess = 0;
bool talking = false;
bool haveState = false;
bool wasConnected = false;
String serialLine;
String pendingMessage;

#if defined(ESP32)
// HC-SR04: never wire a 5 V ECHO directly to the ESP32.
constexpr int TRIG_PIN = 5;
constexpr int ECHO_PIN = 18;  // via voltage divider
// Send the median of three readings. Zero means no valid echo.
void sampleDistance() {
  static unsigned int samples[3] = {};
  static int index = 0;
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long echo = pulseIn(ECHO_PIN, HIGH, 15000);
  samples[index++] = echo >= 116 ? (echo + 29) / 58 : 0;
  if (index < 3) return;
  index = 0;
  unsigned int a = samples[0], b = samples[1], c = samples[2];
  unsigned int cm = a + b + c - min(a, min(b, c)) - max(a, max(b, c));
  String frame = String("distance:") + cm;
  channel.sendTXT(frame);
}
#endif

void setTalking(bool value) {
  digitalWrite(TALKING_PIN, (value != TALKING_ACTIVE_LOW) ? HIGH : LOW);
  if (!haveState || talking != value) {
    talking = value;
    haveState = true;
    Serial.println(value ? "talking=1" : "talking=0");
    if (!pendingMessage.length()) pendingMessage = value ? "talking=1 received" : "talking=0 received";
  }
}

void onSocket(WStype_t type, uint8_t *data, size_t length) {
  if (type == WStype_CONNECTED) {
    online = true;
    lastSuccess = millis();
    lastHeartbeat = millis();
    Serial.println("WebSocket connected");
    channel.sendTXT("message:NodeMCU connected");
#if defined(ESP32)
    channel.sendTXT("lips:ready6");
#endif
  } else if (type == WStype_DISCONNECTED || type == WStype_ERROR) {
    online = false;
#if defined(ESP32)
    Lips::release();
#endif
    setTalking(false);
  } else if (type == WStype_TEXT) {
    String frame((const char *)data, length);
#if defined(ESP32)
    if (frame.startsWith("mouth:")) {
      Lips::level(frame.substring(6).toInt());
      return;
    }
    if (frame.startsWith("lips:")) {
      Lips::configure(frame, channel);
      return;
    }
#endif
    if (frame == R"({"talking":1})" || frame == R"({"talking":0})") {
      lastSuccess = millis();
      setTalking(frame == R"({"talking":1})");
    }
  }
}

void beginSocket() {
  String address(BACKEND_URL);
  int start = address.indexOf("://") + 3;
  int colon = address.lastIndexOf(':');
  String host = address.substring(start, colon);
  uint16_t port = address.substring(colon + 1).toInt();
  channel.begin(host.c_str(), port, "/api/v1/device/ws", "");
  static String auth = String("Authorization: Bearer ") + DEVICE_TOKEN;
  channel.setExtraHeaders(auth.c_str());
  channel.onEvent(onSocket);
  channel.setReconnectInterval(2000);
}

void setup() {
  Serial.begin(115200);
#if defined(ESP32)
  Lips::release();
  pinMode(ECHO_PIN, INPUT);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
#endif
  serialLine.reserve(512);
  pinMode(TALKING_PIN, OUTPUT);
  setTalking(false);
  WiFi.mode(WIFI_STA);
#if defined(ESP32)
  WiFi.setSleep(false);
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
    Serial.printf("Wi-Fi lost, reason=%u\n", info.wifi_sta_disconnected.reason);
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
#endif
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  beginSocket();
  Serial.println("Connecting to Wi-Fi...");
}

void loop() {
  // Enter a line in Serial Monitor to send a message back to the PC.
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') {
      if (serialLine.length()) pendingMessage = serialLine;
      serialLine = "";
    } else if (c != '\r' && serialLine.length() < 512) {
      serialLine += c;
    }
  }
  bool connected = WiFi.status() == WL_CONNECTED;
  if (connected && !wasConnected) {
    Serial.print("Wi-Fi connected. Board IP: ");
    Serial.println(WiFi.localIP());
  }
  if (!connected && wasConnected) {
    setTalking(false);
    online = false;
    channel.disconnect();
  }
  wasConnected = connected;
  if (connected) channel.loop();
  unsigned long now = millis();
  if (online && now - lastSuccess >= (talking ? 3000UL : 35000UL)) {
    setTalking(false);
    online = false;
    channel.disconnect();
  }
#if defined(ESP32)
  // A hotspot can keep the station associated while TCP handshakes stall.
  // Give ordinary WebSocket retries a chance before rejoining the AP.
  static uint32_t lastHealthy = 0;
  static uint32_t retryDelay = 20000;
  if (online) {
    lastHealthy = now;
    retryDelay = 20000;
  } else if (now - lastHealthy >= retryDelay) {
    Serial.printf("Rejoining Wi-Fi, status=%d RSSI=%d\n", (int)WiFi.status(), (int)WiFi.RSSI());
    Lips::release();
    setTalking(false);
    channel.disconnect();
    WiFi.disconnect(false, false, 500);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    wasConnected = false;
    lastHealthy = now;
    retryDelay = retryDelay < 30000 ? retryDelay * 2 : 60000;
  }
#endif
  if (online && now - lastHeartbeat >= 15000UL) {
    channel.sendTXT("heartbeat");
    lastHeartbeat = now;
  }
#if defined(ESP32)
  if (!online && Lips::mask) Lips::release();
  Lips::update(online && talking);
  static unsigned long lastSample = 0;
  if (online && now - lastSample >= 100) {
    lastSample = now;
    sampleDistance();
  }
#endif
  if (online && pendingMessage.length()) {
    String frame = String("message:") + pendingMessage;
    if (channel.sendTXT(frame)) pendingMessage = "";
  }
  delay(1);
}
