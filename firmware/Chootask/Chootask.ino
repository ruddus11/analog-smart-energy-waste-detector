/*
  Team Analog - LDR + DS18B20 + sound -> ThingSpeak channel "Analog"
  Board: ESP32 Dev Module (classic ESP32, not S2/S3/C3)
  Core:  ESP32 Arduino core 3.x
  Libs:  OneWire, DallasTemperature

  ThingSpeak fields written by this sketch:
    field1 = temperature from DS18B20 (deg C, 2 decimals)
             skipped for a cycle if the sensor is not found
    field2 = light level, averaged raw ADC value (0-4095) of the LDR on GPIO 32
    field3 = sound level, highest 50 ms peak-to-peak ADC amplitude since the last upload
             (KY-037/KY-038 mic module AO on GPIO 33)
  field4 (watts) belongs to another teammate and is NEVER sent here.

  ON/OFF detection (LDR on a lab PC power LED) is still computed,
  but only shown on Serial. It is not uploaded.

  LDR wiring (one LDR on GPIO 32 / ADC1_CH4, default):
    3.3V -- LDR -- (GPIO) -- 10k -- GND
    PC LED on -> brighter -> LDR resistance drops -> ADC value rises
  If wired the other way round, set BRIGHT_MEANS_HIGH to false.

  DS18B20 wiring:
    VDD -> 3.3V
    GND -> GND
    DQ  -> any free output-capable GPIO, with a 4.7k pull-up resistor between DQ and 3.3V
  The DQ pin is auto-detected at boot (TEMP_PIN is tried first), and rescanned
  every 60 s while no sensor is found.

  Note: the LDR pin (GPIO 32) is on ADC1. ADC2 cannot be read while Wi-Fi is in use.
  Wi-Fi password / API key live only in secrets.h and must never be printed.

  팀 Analog - LDR + DS18B20 + 소리 -> ThingSpeak 채널 "Analog"
  보드: ESP32 Dev Module (클래식 ESP32, S2/S3/C3 아님)
  코어: ESP32 Arduino core 3.x
  라이브러리: OneWire, DallasTemperature

  이 스케치가 기록하는 ThingSpeak 필드:
    field1 = DS18B20 온도 (섭씨, 소수점 2자리)
             센서를 찾지 못하면 해당 주기에는 생략
    field2 = 조도, GPIO 32 LDR의 평균 원시 ADC 값 (0-4095)
    field3 = 소리 크기, 마지막 업로드 이후 50 ms 피크-투-피크 ADC 진폭의 최댓값
             (KY-037/KY-038 마이크 모듈 AO를 GPIO 33에 연결)
  field4 (전력)는 다른 팀원 담당이므로 여기서 절대 전송하지 않는다.

  ON/OFF 감지 (실습실 PC 전원 LED 위의 LDR)는 계속 계산하지만
  시리얼에만 표시하고 업로드하지 않는다.

  LDR 배선 (GPIO 32 / ADC1_CH4에 LDR 하나, 기본값):
    3.3V -- LDR -- (GPIO) -- 10k -- GND
    PC LED 켜짐 -> 밝아짐 -> LDR 저항 감소 -> ADC 값 증가
  반대로 배선했다면 BRIGHT_MEANS_HIGH를 false로 설정한다.

  DS18B20 배선:
    VDD -> 3.3V
    GND -> GND
    DQ  -> 출력 가능한 빈 GPIO 아무거나, DQ와 3.3V 사이에 4.7k 풀업 저항
  DQ 핀은 부팅 시 자동 감지되며 (TEMP_PIN을 먼저 시도), 센서가 없는 동안
  60초마다 다시 스캔한다.

  참고: LDR 핀(GPIO 32)은 ADC1에 있다. Wi-Fi 사용 중에는 ADC2를 읽을 수 없다.
  Wi-Fi 비밀번호 / API 키는 secrets.h에만 있으며 절대 출력하면 안 된다.
*/

#include <WiFi.h>
#include <HTTPClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include "secrets.h"  // WIFI_SSID, WIFI_PASSWORD, THINGSPEAK_WRITE_KEY / 비밀 정보 3종

// ===================== Adjustable settings ===================== / 조정 가능한 설정

// true: calibration mode (no Wi-Fi / upload, prints raw values and temperature only)
// Set back to false after choosing the thresholds
// (KR) true: 캘리브레이션 모드 (Wi-Fi / 업로드 없이 원시값과 온도만 출력)
// (KR) 임계값을 정한 뒤 다시 false로 설정
const bool CALIBRATION_MODE = false;

// true: brighter -> higher ADC value (3.3V-LDR-GPIO-10k-GND, default wiring)
// false: brighter -> lower ADC value (3.3V-10k-GPIO-LDR-GND, reversed wiring)
// (KR) true: 밝을수록 ADC 값 증가 (3.3V-LDR-GPIO-10k-GND, 기본 배선)
// (KR) false: 밝을수록 ADC 값 감소 (3.3V-10k-GPIO-LDR-GND, 반대 배선)
const bool BRIGHT_MEANS_HIGH = true;

// Preferred DS18B20 data pin. It is scanned first; other candidates follow.
// DATA needs a 4.7k pull-up to 3.3V.
// (KR) 우선 사용할 DS18B20 데이터 핀. 가장 먼저 스캔하고 나머지 후보가 뒤따른다.
// (KR) DATA 핀은 3.3V로 4.7k 풀업이 필요하다.
const int TEMP_PIN = 4;

// GPIOs scanned for a DS18B20. Output-capable pins only, LDR and mic pins excluded
// (32 is the LDR, 33 is the mic; 34-39 are input-only).
// (KR) DS18B20을 찾을 GPIO 목록. 출력 가능한 핀만, LDR과 마이크 핀은 제외
// (KR) (32는 LDR, 33은 마이크; 34-39는 입력 전용).
const int TEMP_CANDIDATES[] = {4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 5, 15, 2};
const int NUM_TEMP_CANDIDATES = sizeof(TEMP_CANDIDATES) / sizeof(TEMP_CANDIDATES[0]);

// LDR pin (ADC1_CH4)
// (KR) LDR 핀 (ADC1_CH4)
const int LDR_PIN = 32;

// Sound sensor pin (ADC1_CH5). Connect the module AO here, NOT DO; DO only gives 0/1
// (KR) 소리 센서 핀 (ADC1_CH5). 모듈의 AO를 여기에 연결, DO 아님; DO는 0/1만 출력
const int SOUND_PIN = 33;

// Sound window (ms): level = max - min of analogRead over this window (peak-to-peak)
// (KR) 소리 측정 구간 (ms): 이 구간 동안 analogRead의 최대 - 최소 (피크-투-피크)
const unsigned long SOUND_WINDOW_MS = 50;

// true: print a p2p scan of all free ADC1 pins every 2 s, to find which pin the mic is on (clap and watch)
// (KR) true: 2초마다 빈 ADC1 핀 전체의 p2p 스캔을 출력해 마이크가 연결된 핀을 찾는다 (박수 치면서 확인)
const bool SHOW_ADC_SCAN = true;
const int ADC_SCAN_PINS[] = {33, 34, 35, 36, 39};
const int NUM_ADC_SCAN_PINS = sizeof(ADC_SCAN_PINS) / sizeof(ADC_SCAN_PINS[0]);

// ON/OFF threshold (0-4095).
// These are placeholder values. Calibrate in front of the real PC (CALIBRATION_MODE) and update them.
//   THRESHOLD  = (ON raw + OFF raw) / 2
//   HYSTERESIS = about 1/4 of the ON/OFF difference; 200 is enough if the difference is large
// (KR) ON/OFF 임계값 (0-4095).
// (KR) 임시 값이다. 실제 PC 앞에서 캘리브레이션(CALIBRATION_MODE)한 뒤 수정할 것.
// (KR)   THRESHOLD  = (ON 원시값 + OFF 원시값) / 2
// (KR)   HYSTERESIS = ON/OFF 차이의 약 1/4; 차이가 크면 200이면 충분
const int THRESHOLD  = 300;
const int HYSTERESIS = 50;

// Number of samples to average and delay between samples (noise reduction)
// (KR) 평균 낼 샘플 수와 샘플 간 지연 (노이즈 감소)
const int SAMPLE_COUNT = 16;
const int SAMPLE_DELAY_US = 200;

// Timing (ms) / 타이밍 (ms)
const unsigned long READ_INTERVAL_MS    = 100;    // LDR read interval / LDR 읽기 주기
const unsigned long SOUND_INTERVAL_MS   = 100;    // Sound window start interval / 소리 측정 구간 시작 주기
const unsigned long TEMP_CONVERT_MS     = 750;    // DS18B20 12-bit conversion time / DS18B20 12비트 변환 시간
const unsigned long TEMP_RESCAN_MS      = 60000;  // DS18B20 pin rescan interval while not found / 센서 미검출 시 핀 재스캔 주기
const unsigned long SERIAL_INTERVAL_MS  = 2000;   // Serial table interval / 시리얼 표 출력 주기
const unsigned long UPLOAD_INTERVAL_MS  = 20000;  // ThingSpeak upload interval (free tier min 15 s, use 20 s) / ThingSpeak 업로드 주기 (무료 최소 15초, 20초 사용)
const unsigned long CALIB_INTERVAL_MS   = 250;    // Calibration mode print interval / 캘리브레이션 모드 출력 주기
const unsigned long WIFI_CONNECT_TIMEOUT_MS = 20000;  // Initial connection timeout / 최초 연결 제한 시간
const unsigned long WIFI_RETRY_MIN_MS   = 5000;   // Reconnect interval, starting value / 재연결 간격 시작값
const unsigned long WIFI_RETRY_MAX_MS   = 60000;  // Reconnect interval, maximum / 재연결 간격 최대값
const uint16_t      HTTP_TIMEOUT_MS     = 10000;  // HTTP response timeout / HTTP 응답 제한 시간

const char* THINGSPEAK_HOST = "http://api.thingspeak.com/update";

// ===================== State ===================== / 상태

// Created for the detected pin (nullptr while no sensor is found)
// (KR) 감지된 핀으로 생성 (센서가 없으면 nullptr)
OneWire*           oneWire    = nullptr;
DallasTemperature* tempSensor = nullptr;
int                tempPin    = -1;
unsigned long      lastTempScanMs = 0;

int  rawVal   = 0;
bool ldrState = false;  // starts OFF / OFF로 시작

// Min/max since boot, used in calibration mode
// (KR) 부팅 이후 최소/최대값, 캘리브레이션 모드에서 사용
int rawMin = 4095;
int rawMax = 0;

// Sound level of the latest window, and the highest since the last upload
// (KR) 최근 구간의 소리 크기, 그리고 마지막 업로드 이후 최댓값
int soundLevel = 0;
int soundMax   = 0;
unsigned long lastSoundMs = 0;

float         tempC         = DEVICE_DISCONNECTED_C;
bool          tempValid     = false;
bool          tempChecked   = false;  // true after the first conversion result was read / 첫 변환 결과를 읽은 뒤 true
unsigned long tempRequestMs = 0;

unsigned long lastReadMs   = 0;
unsigned long lastSerialMs = 0;
unsigned long lastUploadMs = 0;
bool          uploadedOnce = false;  // try the first upload right away / 첫 업로드는 즉시 시도

unsigned long lastWifiTryMs = 0;
unsigned long wifiRetryMs   = WIFI_RETRY_MIN_MS;
bool          wifiWasUp     = false;

char lastUploadMsg[80] = "none yet";

// ===================== LDR sensors ===================== / LDR 센서

// Read SAMPLE_COUNT times and return the average / SAMPLE_COUNT번 읽어 평균 반환
int readAveraged(int pin) {
  long sum = 0;
  for (int i = 0; i < SAMPLE_COUNT; i++) {
    sum += analogRead(pin);
    delayMicroseconds(SAMPLE_DELAY_US);
  }
  return (int)(sum / SAMPLE_COUNT);
}

// Read the LDR into rawVal
// (KR) LDR 값을 읽어 rawVal에 저장
void readLdr() {
  rawVal = readAveraged(LDR_PIN);
}

// ON/OFF decision with hysteresis.
// Separate upper/lower limits keep the state from flickering near the threshold
// (KR) 히스테리시스를 적용한 ON/OFF 판정.
// (KR) 상한/하한을 분리해 임계값 근처에서 상태가 깜빡이지 않게 한다
void updateState() {
  int high = THRESHOLD + HYSTERESIS;
  int low  = THRESHOLD - HYSTERESIS;

  if (!ldrState) {
    bool goOn = BRIGHT_MEANS_HIGH ? (rawVal >= high) : (rawVal <= low);
    if (goOn) ldrState = true;
  } else {
    bool goOff = BRIGHT_MEANS_HIGH ? (rawVal <= low) : (rawVal >= high);
    if (goOff) ldrState = false;
  }
}

// ===================== Sound sensor ===================== / 소리 센서

// Sample the pin as fast as possible for windowMs and return max - min (short blocking)
// (KR) windowMs 동안 최대한 빠르게 샘플링해 최대 - 최소를 반환 (짧은 블로킹)
int readPeakToPeak(int pin, unsigned long windowMs) {
  int lo = 4095;
  int hi = 0;
  unsigned long start = millis();
  while (millis() - start < windowMs) {
    int v = analogRead(pin);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return (hi >= lo) ? (hi - lo) : 0;
}

// Measure one window and update the max since the last upload
// (KR) 한 구간을 측정하고 마지막 업로드 이후 최댓값을 갱신
void readSound() {
  soundLevel = readPeakToPeak(SOUND_PIN, SOUND_WINDOW_MS);
  if (soundLevel > soundMax) soundMax = soundLevel;
}

// e.g. ADC scan p2p: 33=812 34=3 35=5 36=2 39=4
// (KR) 출력 예시
void printAdcScan() {
  Serial.print("ADC scan p2p:");
  for (int i = 0; i < NUM_ADC_SCAN_PINS; i++) {
    Serial.printf(" %d=%d", ADC_SCAN_PINS[i], readPeakToPeak(ADC_SCAN_PINS[i], SOUND_WINDOW_MS));
  }
  Serial.println();
}

// ===================== DS18B20 (non-blocking) ===================== / DS18B20 (논블로킹)

// True if a DS18B20 (family code 0x28, valid CRC) answers on this pin
// (KR) 이 핀에서 DS18B20 (패밀리 코드 0x28, 유효한 CRC)이 응답하면 true
bool probeDs18b20(int pin) {
  OneWire probe(pin);
  if (!probe.reset()) return false;  // no presence pulse / 프레즌스 펄스 없음

  uint8_t addr[8];
  probe.reset_search();
  while (probe.search(addr)) {
    if (addr[0] == 0x28 && OneWire::crc8(addr, 7) == addr[7]) return true;
  }
  return false;
}

// Scan TEMP_PIN first, then the other candidates. Returns the pin or -1
// (KR) TEMP_PIN을 먼저, 그다음 나머지 후보를 스캔. 찾은 핀 또는 -1 반환
int scanDs18b20() {
  for (int i = -1; i < NUM_TEMP_CANDIDATES; i++) {
    int pin = (i < 0) ? TEMP_PIN : TEMP_CANDIDATES[i];
    if (i >= 0 && pin == TEMP_PIN) continue;  // already tried first / 이미 먼저 시도함
    Serial.printf("Scanning GPIO %d...\n", pin);
    if (probeDs18b20(pin)) return pin;
  }
  return -1;
}

void startTemperature() {
  lastTempScanMs = millis();
  int pin = scanDs18b20();
  if (pin < 0) {
    Serial.println("DS18B20 not found on any pin - check wiring (DQ needs 4.7k pull-up to 3.3V)");
    tempValid   = false;
    tempChecked = true;  // do not hold back uploads; field1 is skipped / 업로드는 막지 않고 field1만 생략
    return;
  }

  Serial.printf("DS18B20 found on GPIO %d\n", pin);
  delete tempSensor;
  delete oneWire;
  tempPin    = pin;
  oneWire    = new OneWire(pin);
  tempSensor = new DallasTemperature(oneWire);

  tempSensor->begin();
  tempSensor->setWaitForConversion(false);  // requestTemperatures() returns immediately / requestTemperatures()가 즉시 반환됨
  tempSensor->requestTemperatures();
  tempRequestMs = millis();
  tempChecked   = false;  // wait for the first reading from the new sensor / 새 센서의 첫 측정값을 기다림
}

// Read the result once the conversion time has passed, then start the next conversion.
// While no sensor is found, rescan every TEMP_RESCAN_MS.
// (KR) 변환 시간이 지나면 결과를 읽고 다음 변환을 시작한다.
// (KR) 센서가 없는 동안에는 TEMP_RESCAN_MS마다 다시 스캔한다.
void handleTemperature() {
  if (tempSensor == nullptr) {
    if (millis() - lastTempScanMs >= TEMP_RESCAN_MS) startTemperature();
    return;
  }

  if (millis() - tempRequestMs < TEMP_CONVERT_MS) return;

  float t = tempSensor->getTempCByIndex(0);
  if (t == DEVICE_DISCONNECTED_C) {
    tempValid = false;
  } else {
    tempC = t;
    tempValid = true;
  }
  tempChecked = true;

  tempSensor->requestTemperatures();
  tempRequestMs = millis();
}

void printTemperature() {
  if (tempValid) {
    Serial.printf("Temp: %.2f C\n", tempC);
  } else if (tempSensor == nullptr) {
    Serial.println("Temp: sensor not found (rescanning every 60 s)");
  } else {
    Serial.println("Temp: sensor not found");
  }
}

// ===================== Wi-Fi ===================== / 와이파이

bool keyConfigured() {
  return THINGSPEAK_WRITE_KEY != nullptr && strlen(THINGSPEAK_WRITE_KEY) > 0;
}

void printWifiInfo() {
  Serial.printf("Wi-Fi connected  IP: %s  RSSI: %d dBm\n",
                WiFi.localIP().toString().c_str(), WiFi.RSSI());
}

// Initial connection: wait up to WIFI_CONNECT_TIMEOUT_MS
// (KR) 최초 연결: 최대 WIFI_CONNECT_TIMEOUT_MS까지 대기
void connectWifi() {
  Serial.printf("Connecting to Wi-Fi: SSID \"%s\"\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < WIFI_CONNECT_TIMEOUT_MS) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();

  lastWifiTryMs = millis();
  if (WiFi.status() == WL_CONNECTED) {
    wifiWasUp = true;
    printWifiInfo();
  } else {
    Serial.println("Wi-Fi connection failed (check 2.4 GHz, SSID/password). Will keep retrying in loop.");
  }
}

// If disconnected, reconnect with backoff (not on every loop pass)
// (KR) 연결이 끊기면 백오프를 두고 재연결 (매 loop마다 시도하지 않음)
void handleWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wifiWasUp) {
      Serial.print("Wi-Fi reconnected. ");
      printWifiInfo();
    }
    wifiWasUp = true;
    wifiRetryMs = WIFI_RETRY_MIN_MS;
    return;
  }

  if (wifiWasUp) {
    Serial.println("Wi-Fi lost. Pausing uploads and trying to reconnect.");
    wifiWasUp = false;
    lastWifiTryMs = millis();  // give auto-reconnect a moment first / 자동 재연결에 잠시 시간을 줌
    return;
  }

  if (millis() - lastWifiTryMs >= wifiRetryMs) {
    Serial.printf("Retrying Wi-Fi (next interval %lu s)\n", wifiRetryMs / 1000);
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastWifiTryMs = millis();
    wifiRetryMs = min(wifiRetryMs * 2, WIFI_RETRY_MAX_MS);
  }
}

// ===================== ThingSpeak ===================== / 씽스피크

void uploadThingSpeak() {
  if (!keyConfigured()) {
    snprintf(lastUploadMsg, sizeof(lastUploadMsg), "skipped (no API key)");
    Serial.println("Upload skipped: THINGSPEAK_WRITE_KEY is empty.");
    return;
  }

  // field1 = temperature, field2 = LDR raw, field3 = sound max. Never send field4 (watts)
  // (KR) field1 = 온도, field2 = LDR 원시값, field3 = 소리 최댓값. field4 (전력)는 절대 전송하지 않음
  char url[256];
  int len = snprintf(url, sizeof(url), "%s?api_key=%s", THINGSPEAK_HOST, THINGSPEAK_WRITE_KEY);
  if (tempValid) {
    len += snprintf(url + len, sizeof(url) - len, "&field1=%.2f", tempC);
  }
  snprintf(url + len, sizeof(url) - len, "&field2=%d&field3=%d", rawVal, soundMax);
  soundMax = 0;  // start a new max for the next upload / 다음 업로드를 위해 최댓값 초기화

  HTTPClient http;
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);

  if (!http.begin(url)) {
    snprintf(lastUploadMsg, sizeof(lastUploadMsg), "failed (http.begin)");
    Serial.println("Upload failed: http.begin() error");
    return;
  }

  const char* note = tempValid ? "" : ", field1 skipped";
  int code = http.GET();
  if (code == HTTP_CODE_OK) {
    String body = http.getString();
    body.trim();
    long entryId = body.toInt();
    if (entryId > 0) {
      snprintf(lastUploadMsg, sizeof(lastUploadMsg), "ok (entry #%ld%s)", entryId, note);
      Serial.printf("Upload ok (entry #%ld%s)\n", entryId, note);
    } else {
      // ThingSpeak returns 200 + "0" when it rejects an update (interval too short, wrong key, ...)
      // (KR) ThingSpeak는 업데이트를 거부하면 200 + "0"을 반환한다 (간격이 너무 짧음, 잘못된 키 등)
      snprintf(lastUploadMsg, sizeof(lastUploadMsg), "failed (HTTP 200, response \"%.20s\")", body.c_str());
      Serial.printf("Upload failed: HTTP 200, response \"%.40s\" (interval under 15 s or wrong key)\n", body.c_str());
    }
  } else if (code > 0) {
    String body = http.getString();
    snprintf(lastUploadMsg, sizeof(lastUploadMsg), "failed (HTTP %d)", code);
    Serial.printf("Upload failed: HTTP %d, response \"%.60s\"\n", code, body.c_str());
  } else {
    snprintf(lastUploadMsg, sizeof(lastUploadMsg), "failed (%s)", http.errorToString(code).c_str());
    Serial.printf("Upload failed: %s\n", http.errorToString(code).c_str());
  }
  http.end();
}

// ===================== Serial output ===================== / 시리얼 출력

void printTable() {
  Serial.println();
  Serial.printf("[%lu s]\n", millis() / 1000);
  Serial.printf("LDR (GPIO %d): raw %d | state %s\n", LDR_PIN, rawVal, ldrState ? "ON" : "OFF");
  printTemperature();
  Serial.printf("Sound (GPIO %d): level %d | max since upload %d\n", SOUND_PIN, soundLevel, soundMax);
  if (SHOW_ADC_SCAN) printAdcScan();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("Wi-Fi: connected (RSSI %d dBm) | Last upload: %s\n", WiFi.RSSI(), lastUploadMsg);
  } else {
    Serial.printf("Wi-Fi: disconnected (waiting to reconnect) | Last upload: %s\n", lastUploadMsg);
  }
}

void printCalibrationLine() {
  // e.g. LDR (GPIO 32): raw 1234 [ 120-3010]  Temp 23.50 C
  // (KR) 출력 예시
  Serial.printf("LDR (GPIO %d): raw %4d [%4d-%4d]  ", LDR_PIN, rawVal, rawMin, rawMax);
  if (tempValid) {
    Serial.printf("Temp %.2f C\n", tempC);
  } else {
    Serial.println("Temp: sensor not found");
  }
}

void printBanner() {
  Serial.println();
  Serial.println("========================================");
  Serial.println(" Team Analog / LDR + DS18B20 + Sound / ThingSpeak");
  Serial.println("========================================");
  Serial.printf("LDR -> GPIO %d (ADC1_CH4)\n", LDR_PIN);
  Serial.printf("Sound -> GPIO %d (ADC1_CH5, module AO)\n", SOUND_PIN);
  if (tempSensor != nullptr) {
    Serial.printf("DS18B20 -> GPIO %d, devices found: %d\n", tempPin, tempSensor->getDeviceCount());
  } else {
    Serial.println("DS18B20 -> not found (field1 skipped, rescanning every 60 s)");
  }
  Serial.println("Upload: field1 = temperature (C), field2 = LDR raw, field3 = sound max (p2p)");
  Serial.printf("Brightness direction: %s\n", BRIGHT_MEANS_HIGH ? "brighter = higher raw" : "brighter = lower raw");
  Serial.printf("Mode: %s\n", CALIBRATION_MODE ? "calibration (no Wi-Fi / upload)" : "normal (ThingSpeak upload)");
}

void printCalibrationHelp() {
  Serial.println();
  Serial.println("[Calibration mode]");
  Serial.println("1) Turn the PC power LED on/off and note the ON raw and OFF raw.");
  Serial.println("   [min-max] in brackets is the minimum/maximum since boot.");
  Serial.println("2) THRESHOLD  = (ON raw + OFF raw) / 2");
  Serial.println("3) HYSTERESIS = about 1/4 of the difference (200 if the difference is large)");
  Serial.println("4) Put the values in the code, set CALIBRATION_MODE to false, and upload again.");
  Serial.println();
}

// ===================== setup / loop ===================== / 초기화 / 메인 루프

void setup() {
  Serial.begin(115200);
  delay(1000);

  analogReadResolution(12);           // 0-4095 / 12비트 범위
  analogSetAttenuation(ADC_11db);     // about 0-3.3 V range / 약 0-3.3 V 범위
  pinMode(LDR_PIN, INPUT);
  pinMode(SOUND_PIN, INPUT);

  startTemperature();
  printBanner();

  if (CALIBRATION_MODE) {
    printCalibrationHelp();
    return;  // no Wi-Fi in calibration mode / 캘리브레이션 모드에서는 Wi-Fi 사용 안 함
  }

  Serial.printf("ThingSpeak key configured: %s\n", keyConfigured() ? "yes" : "no");
  connectWifi();
}

void loop() {
  unsigned long now = millis();

  handleTemperature();

  if (CALIBRATION_MODE) {
    if (now - lastReadMs >= CALIB_INTERVAL_MS) {
      lastReadMs = now;
      readLdr();
      if (rawVal < rawMin) rawMin = rawVal;
      if (rawVal > rawMax) rawMax = rawVal;
      printCalibrationLine();
    }
    return;
  }

  if (now - lastReadMs >= READ_INTERVAL_MS) {
    lastReadMs = now;
    readLdr();
    updateState();
  }

  if (now - lastSoundMs >= SOUND_INTERVAL_MS) {
    lastSoundMs = now;
    readSound();
  }

  handleWifi();

  if (now - lastSerialMs >= SERIAL_INTERVAL_MS) {
    lastSerialMs = now;
    printTable();
  }

  // Upload only while connected and after the first temperature reading.
  // Keep 20 s spacing based on the attempt time
  // (KR) Wi-Fi 연결 중이고 첫 온도 측정 이후에만 업로드한다.
  // (KR) 시도 시각 기준으로 20초 간격을 유지
  if (WiFi.status() == WL_CONNECTED && tempChecked &&
      (!uploadedOnce || now - lastUploadMs >= UPLOAD_INTERVAL_MS)) {
    lastUploadMs = now;
    uploadedOnce = true;
    uploadThingSpeak();
  }
}
