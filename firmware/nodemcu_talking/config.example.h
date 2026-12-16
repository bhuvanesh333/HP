#pragma once

// Copy this file to config.h, then fill in your local connection details.
const char* WIFI_SSID = "YOUR_WIFI_OR_HOTSPOT_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
// Use the PC's address on the same network, never localhost or 0.0.0.0.
const char* BACKEND_URL = "http://192.168.1.100:8027";
const char* DEVICE_TOKEN = "COPY_DEVICE_TOKEN_FROM_BACKEND_ENV";

// ESP8266 NodeMCU onboard LED: GPIO2, active LOW.
// Change these for your board or external output circuit.
const int TALKING_PIN = 2;
const bool TALKING_ACTIVE_LOW = true;
