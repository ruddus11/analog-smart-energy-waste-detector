
/*
 * ESP32 Wi-Fi Test - Team Analog (자동 전환 버전)
 * 순서: 1) 주변 SSID 스캔 → 2) A: 학교 WS Mobile(PEAP) 접속 + 인터넷 확인
 *       → 실패 시 3) B: 폰 핫스팟 접속 + 인터넷 확인 → 4) 결과 요약
 * 주의: ESP32는 2.4GHz만 지원합니다. (아이폰 핫스팟은 '호환성 최대화' ON)
 * 주의: 이 파일에는 계정/비밀번호가 들어 있으니 공유 금지
 */
#include <WiFi.h>
#include <HTTPClient.h>
#if __has_include("esp_eap_client.h")
  #include "esp_eap_client.h"
  #define EAP_DISABLE() esp_wifi_sta_enterprise_disable()
#else
  #include "esp_wpa2.h"
  #define EAP_DISABLE() esp_wifi_sta_wpa2_ent_disable()
#endif

const bool  USE_A        = false;
const char* A_SSID       = "";
const char* EAP_IDENTITY = "";
const char* EAP_USERNAME = "";
const char* EAP_PASSWORD = "";

// B: 304 공유기 (WPA2-Personal, 비번만 사용)
const char* B_SSID       = "your-wifi-ssid";
const char* B_PASSWORD   = "your-wifi-password";

// (선택) ThingSpeak Write API Key. 비워두면 업로드 테스트는 SKIP
const char* THINGSPEAK_WRITE_KEY = "your-thingspeak-write-key";

const char* TEST_HOST = "api.thingspeak.com";
const char* TEST_URL  = "http://api.thingspeak.com/";
const unsigned long CONNECT_TIMEOUT_MS = 20000;   // 접속 대기 최대 20초

// ===================== 결과 저장용 =====================
enum Result { R_SKIP, R_PASS, R_FAIL };
struct NetResult {
  const char* label; const char* mode; const char* ssid;
  Result scan = R_FAIL, wifi = R_SKIP, dns = R_SKIP, http = R_SKIP, ts = R_SKIP;
  int scanRssi = 0, rssi = 0, httpCode = 0;
  String ip = "";
  bool tried = false;
};
NetResult netA, netB;

const char* encName(wifi_auth_mode_t t) {
  switch (t) {
    case WIFI_AUTH_OPEN:            return "OPEN";
    case WIFI_AUTH_WEP:             return "WEP";
    case WIFI_AUTH_WPA_PSK:         return "WPA-PSK";
    case WIFI_AUTH_WPA2_PSK:        return "WPA2-PSK";
    case WIFI_AUTH_WPA_WPA2_PSK:    return "WPA/WPA2-PSK";
    case WIFI_AUTH_WPA2_ENTERPRISE: return "WPA2-ENTERPRISE";
    case WIFI_AUTH_WPA3_PSK:        return "WPA3-PSK";
    case WIFI_AUTH_WPA2_WPA3_PSK:   return "WPA2/WPA3-PSK";
    default:                        return "OTHER";
  }
}
const char* rssiQuality(int rssi) {
  if (rssi >= -60) return "좋음";
  if (rssi >= -70) return "보통";
  if (rssi >= -80) return "약함";
  return "매우 약함";
}
const char* resStr(Result r) { return r == R_PASS ? "PASS" : (r == R_FAIL ? "FAIL" : "SKIP"); }

// 1) 주변 SSID 스캔 (A, B 둘 다 찾기)
void scanNetworks() {
  Serial.println("\n[1] 주변 Wi-Fi 스캔 중...");
  int n = WiFi.scanNetworks();
  if (n <= 0) { Serial.println("  발견된 네트워크 없음"); return; }
  Serial.printf("  %d개 발견\n", n);
  Serial.println("  No | SSID                             | RSSI | CH | 암호화");
  Serial.println("  ---+----------------------------------+------+----+----------------");
  for (int i = 0; i < n; i++) {
    String ssid = WiFi.SSID(i);
    if (ssid.length() == 0) ssid = "(숨김)";
    Serial.printf("  %2d | %-32s | %4d | %2d | %s\n",
                  i + 1, ssid.c_str(), WiFi.RSSI(i), WiFi.channel(i), encName(WiFi.encryptionType(i)));
    if (netA.scan == R_FAIL && ssid == A_SSID) { netA.scan = R_PASS; netA.scanRssi = WiFi.RSSI(i); }
    if (netB.scan == R_FAIL && ssid == B_SSID) { netB.scan = R_PASS; netB.scanRssi = WiFi.RSSI(i); }
  }
  NetResult* nets[2] = { &netA, &netB };
  for (NetResult* r : nets) {
    if (r->scan == R_PASS)
      Serial.printf("  → %s \"%s\" 발견 (RSSI %d dBm, %s)\n", r->label, r->ssid, r->scanRssi, rssiQuality(r->scanRssi));
    else
      Serial.printf("  → %s \"%s\" 없음 (이름 오타 / 5GHz 전용 / 범위 밖 확인)\n", r->label, r->ssid);
  }
  WiFi.scanDelete();
}

// 인터넷 도달 확인: DNS → HTTP GET
void checkInternet(NetResult& r) {
  Serial.printf("  인터넷 확인 (%s)...\n", TEST_HOST);
  IPAddress ip;
  if (WiFi.hostByName(TEST_HOST, ip)) {
    r.dns = R_PASS; Serial.print("  DNS 조회 성공: "); Serial.println(ip);
  } else {
    r.dns = R_FAIL; r.http = R_SKIP; Serial.println("  DNS 조회 실패 (외부망 차단 가능성)"); return;
  }
  HTTPClient http;
  http.setTimeout(10000);
  http.begin(TEST_URL);
  r.httpCode = http.GET();
  if (r.httpCode >= 200 && r.httpCode < 300) {
    r.http = R_PASS; Serial.printf("  HTTP GET 성공: 코드 %d\n", r.httpCode);
  } else if (r.httpCode >= 300 && r.httpCode < 400) {
    r.http = R_FAIL; Serial.printf("  HTTP 코드 %d (리다이렉트) → 웹 로그인(캡티브 포털) 네트워크일 수 있음\n", r.httpCode);
  } else if (r.httpCode > 0) {
    r.http = R_PASS; Serial.printf("  HTTP 코드 %d (서버 응답은 있음)\n", r.httpCode);
  } else {
    r.http = R_FAIL; Serial.printf("  HTTP GET 실패: %s\n", http.errorToString(r.httpCode).c_str());
  }
  http.end();
}

// ThingSpeak 업로드 테스트: field1 에 RSSI 기록
void testThingSpeak(NetResult& r) {
  if (strlen(THINGSPEAK_WRITE_KEY) == 0) return;
  Serial.println("  ThingSpeak 업로드 테스트...");
  HTTPClient http;
  String url = String("http://api.thingspeak.com/update?api_key=") + THINGSPEAK_WRITE_KEY +
               "&field1=" + String(WiFi.RSSI());
  http.begin(url);
  int code = http.GET();
  String body = http.getString();
  http.end();
  if (code == 200 && body.toInt() > 0) { r.ts = R_PASS; Serial.printf("  업로드 성공 (entry #%s)\n", body.c_str()); }
  else { r.ts = R_FAIL; Serial.printf("  업로드 실패 (HTTP %d, 응답 \"%s\")\n", code, body.c_str()); }
}

// 접속 대기 공통
bool waitConnect(NetResult& r) {
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < CONNECT_TIMEOUT_MS) { delay(500); Serial.print("."); }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    r.wifi = R_PASS; r.ip = WiFi.localIP().toString(); r.rssi = WiFi.RSSI();
    Serial.printf("  접속 성공 (%.1f초)\n", (millis() - start) / 1000.0);
    Serial.print("  IP 주소   : "); Serial.println(WiFi.localIP());
    Serial.print("  게이트웨이: "); Serial.println(WiFi.gatewayIP());
    Serial.printf("  RSSI      : %d dBm (%s)\n", r.rssi, rssiQuality(r.rssi));
    return true;
  }
  r.wifi = R_FAIL;
  Serial.printf("  접속 실패 (status=%d). 계정/비밀번호, 2.4GHz 여부, MAC 등록 필요 여부 확인\n", WiFi.status());
  return false;
}

void resetWifi() {
  WiFi.disconnect(true, true);
  EAP_DISABLE();
  delay(500);
  WiFi.mode(WIFI_STA);
  delay(200);
}

// 하나의 네트워크 전체 테스트. 인터넷까지 되면 true
bool runTest(NetResult& r, bool enterprise) {
  r.tried = true;
  Serial.printf("\n[%s] \"%s\" 접속 시도 (%s)...\n", r.label, r.ssid, r.mode);
  if (enterprise) {
    // CA 인증서 없이 접속 (테스트용)
    WiFi.begin(A_SSID, WPA2_AUTH_PEAP, EAP_IDENTITY, EAP_USERNAME, EAP_PASSWORD);
  } else {
    WiFi.begin(B_SSID, B_PASSWORD);
  }
  if (!waitConnect(r)) return false;
  checkInternet(r);
  if (r.http == R_PASS) testThingSpeak(r);
  return r.http == R_PASS;
}

void printBlock(NetResult& r) {
  Serial.printf("  [%s] %s / \"%s\"\n", r.label, r.mode, r.ssid);
  if (!r.tried) { Serial.println("     시도 안 함 (앞 네트워크 성공)"); return; }
  Serial.printf("     SCAN %s (%d dBm) | WIFI %s | DNS %s | HTTP %s (코드 %d) | TS %s\n",
                resStr(r.scan), r.scanRssi, resStr(r.wifi), resStr(r.dns), resStr(r.http), r.httpCode, resStr(r.ts));
  if (r.wifi == R_PASS) Serial.printf("     IP %s, RSSI %d dBm\n", r.ip.c_str(), r.rssi);
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n===== ESP32 Wi-Fi Test - Team Analog (자동 전환) =====");
  netA.label = "A 학교";   netA.mode = "WPA2-Enterprise (PEAP)"; netA.ssid = A_SSID;
  netB.label = "B 304";   netB.mode = "WPA2-Personal"; netB.ssid = B_SSID;

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true);
  delay(200);

  scanNetworks();
  const char* finalMsg = "둘 다 FAIL";
  if (USE_A && runTest(netA, true)) {
    finalMsg = "학교 Wi-Fi 사용";
  } else {
    if (USE_A) {
      Serial.println("\n  → 학교 Wi-Fi 실패, B로 전환합니다");
      resetWifi();
    }
    if (runTest(netB, false)) finalMsg = "304 Wi-Fi 사용";
  }

  Serial.println("\n================ 결과 요약 ================");
  Serial.printf("  MAC 주소 : %s\n", WiFi.macAddress().c_str());
  printBlock(netA);
  printBlock(netB);
  Serial.printf("  >>> 최종: %s\n", finalMsg);
  Serial.println("===========================================");
  Serial.println("  (EN 버튼을 누르면 테스트를 다시 실행합니다)");
}

void loop() {
  static unsigned long last = 0;
  if (WiFi.status() == WL_CONNECTED && millis() - last > 10000) {
    last = millis();
    Serial.printf("[모니터] RSSI %d dBm (%s)\n", WiFi.RSSI(), rssiQuality(WiFi.RSSI()));
  }
}
