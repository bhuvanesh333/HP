#if defined(ESP8266)
#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#elif defined(ESP32)
#include <WiFi.h>
#include <HTTPClient.h>
#else
#error "Select an ESP8266 NodeMCU or ESP32 board."
#endif
#include "config.h"

unsigned long lastPoll = 0;
unsigned long lastSuccess = 0;
bool talking = false;
bool haveState = false;
bool wasConnected = false;
String serialLine;
String pendingMessage;

void setTalking(bool value) {
  digitalWrite(TALKING_PIN, (value != TALKING_ACTIVE_LOW) ? HIGH : LOW);
  if (!haveState || talking != value) {
    talking = value;
    haveState = true;
    Serial.println(value ? "talking=1" : "talking=0");
    if (!pendingMessage.length()) pendingMessage = value ? "talking=1 received" : "talking=0 received";
  }
}

void pollTalking() {
  WiFiClient client;
  client.setTimeout(800);
  HTTPClient http;
  http.setTimeout(800);
  if (!http.begin(client, String(BACKEND_URL) + "/api/v1/device/talking")) return;
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  int code = http.GET();
  if (code == 200) {
    String state = http.getString();
    state.trim();
    if (state == "talking=1" || state == "talking=0") {
      lastSuccess = millis();
      setTalking(state == "talking=1");
    }
  } else {
    static unsigned long lastError = 0;
    if (millis() - lastError > 5000) {
      Serial.print("PC connection failed, HTTP status: ");
      Serial.println(code);
      lastError = millis();
    }
  }
  http.end();
}

void sendMessage() {
  if (!pendingMessage.length()) return;
  WiFiClient client;
  client.setTimeout(800);
  HTTPClient http;
  http.setTimeout(800);
  if (!http.begin(client, String(BACKEND_URL) + "/api/v1/device/messages")) return;
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  http.addHeader("Content-Type", "text/plain");
  if (http.POST(pendingMessage) == 200) pendingMessage = "";
  http.end();
}

void setup() {
  Serial.begin(115200);
  serialLine.reserve(512);
  pinMode(TALKING_PIN, OUTPUT);
  setTalking(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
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
    pendingMessage = "NodeMCU connected";
  }
  wasConnected = connected;
  if (connected && millis() - lastPoll >= 100) {
    lastPoll = millis();
    pollTalking();
    if (talking && millis() - lastSuccess >= 3000) setTalking(false);
    sendMessage();
  }
  // Reset the output if Wi-Fi, the PC, or the backend disappears.
  if (talking && (!connected || millis() - lastSuccess >= 3000)) setTalking(false);
  delay(1);
}
