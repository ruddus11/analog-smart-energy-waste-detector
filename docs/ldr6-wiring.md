# LDR 6채널 배선 및 사용법 (Team Analog, W4)

스케치: `ldr6_thingspeak/ldr6_thingspeak.ino`
보드: **ESP32 Dev Module** (classic ESP32), 시리얼 115200

---

## 1. 이 스케치가 하는 일

- 실습실 PC 6대의 **전원 LED** 위에 LDR(조도 센서)을 하나씩 붙인다.
- ESP32 가 LDR 전압을 읽어 PC 가 **켜졌는지(ON) / 꺼졌는지(OFF)** 판단한다.
- 판단 결과를 ThingSpeak **field1~6** 에 `1`(ON) / `0`(OFF) 으로 20초마다 올린다.
- raw ADC 값은 ThingSpeak 에 보내지 않는다 (대시보드 사양).
- **field7(온도), field8(소리)는 다른 팀원 담당**이므로 이 스케치는 건드리지 않는다.

---

## 2. 핀 배치

Wi-Fi 를 쓰는 동안 ADC2 는 동작하지 않기 때문에 **전부 ADC1 핀**만 사용한다.

| PC  | ThingSpeak | GPIO | ADC1 채널 | 비고 |
|-----|-----------|------|-----------|------|
| PC1 | field1 | 32 | ADC1_CH4 | |
| PC2 | field2 | 33 | ADC1_CH5 | |
| PC3 | field3 | 34 | ADC1_CH6 | 입력 전용 |
| PC4 | field4 | 35 | ADC1_CH7 | 입력 전용 |
| PC5 | field5 | 36 | ADC1_CH0 | 입력 전용, 보드 표기 **VP** |
| PC6 | field6 | 39 | ADC1_CH3 | 입력 전용, 보드 표기 **VN** |

- GPIO 34/35/36/39 는 **입력 전용**이다. LED 출력 등으로는 쓸 수 없다. 내부 풀업/풀다운도 없다 (그래서 외부 10kΩ 가 꼭 필요).
- 보드에 따라 36/39 가 `VP` / `VN` 또는 `SVP` / `SVN` 으로 적혀 있다.

---

## 3. 분압 회로 배선

채널마다 **LDR 1개 + 10kΩ 저항 1개**로 분압 회로를 만든다. 6채널 모두 같은 방식.

### 3-1. 기본 배선 (권장) -> `BRIGHT_MEANS_HIGH = true`

```
  3.3V ──── LDR ────┬──── 10kΩ ──── GND
                    │
                  GPIO (32/33/34/35/36/39)
```

- PC LED 켜짐 -> 밝아짐 -> LDR 저항 감소 -> GPIO 전압 상승 -> **raw 값 증가**
- 코드 기본값 `const bool BRIGHT_MEANS_HIGH = true;` 그대로 사용.

### 3-2. 반대 배선 -> `BRIGHT_MEANS_HIGH = false`

```
  3.3V ──── 10kΩ ────┬──── LDR ──── GND
                     │
                   GPIO
```

- 밝아짐 -> LDR 저항 감소 -> GPIO 전압 하락 -> **raw 값 감소**
- 이렇게 배선했다면 스케치 상단에서 다음처럼 바꾼다.

```cpp
const bool BRIGHT_MEANS_HIGH = false;
```

6채널 모두 **같은 방향**으로 배선할 것. (방향 설정은 6채널 공통 1개)

### 3-3. 전원과 GND

- 분압 회로 위쪽은 반드시 **3.3V** 에 연결한다. **5V(VIN) 금지.** ESP32 ADC 핀은 3.3V 까지만 견딘다.
- 모든 10kΩ / LDR 의 GND 는 **ESP32 GND 와 공통**으로 묶는다.
- 브레드보드 전원 레일 하나에 3.3V, 하나에 GND 를 잡고 6채널을 나눠 꽂으면 편하다.
- LDR 선이 길어지면 노이즈가 커진다. 코드에서 16회 평균을 내지만 선은 되도록 짧게, 꼬아서 사용.

---

## 4. Arduino IDE 에서 열기

1. `W04/ldr6_thingspeak/ldr6_thingspeak.ino` 를 연다. (폴더 이름과 .ino 이름이 같아야 한다)
2. **`secrets.h` 가 `.ino` 와 같은 폴더**에 있어야 한다.
   - 없으면 `secrets.example.h` 를 복사해서 `secrets.h` 로 이름을 바꾸고 Wi-Fi 이름/비밀번호, ThingSpeak Write API Key 를 넣는다.
3. 보드: **Tools > Board > esp32 > ESP32 Dev Module**
   - ESP32 보드 패키지(Espressif, 3.x) 가 설치되어 있어야 한다.
4. 포트 선택 후 업로드.
5. 시리얼 모니터 **115200 baud** 로 연다.
   - 업로드가 안 되면 업로드 시작 때 보드의 **BOOT** 버튼을 누르고 있다가 "Connecting..." 이후 뗀다.

부팅하면 `Team Analog / LDR x6 / ThingSpeak` 배너, 핀 배치, 현재 모드가 출력된다.
Wi-Fi 비밀번호와 API 키는 **출력되지 않는다** (SSID 와 `키 설정됨: yes/no` 만 표시).

---

## 5. 보정 (Calibration) - 반드시 실제 PC 앞에서

코드의 `THRESHOLD`(기본 2000), `HYSTERESIS`(기본 200)는 **임시값**이다. 실습실 조명, LED 밝기, LDR 위치마다 값이 다르므로 꼭 보정해야 한다.

1. 스케치 상단에서 `const bool CALIBRATION_MODE = true;` 로 바꾼다.
2. 업로드한다. 이 모드에서는 Wi-Fi 연결도, 업로드도 하지 않는다.
3. 시리얼 모니터에 약 0.25초마다 이런 줄이 나온다.
   ```
   PC1 2875[ 610-2950]  PC2  640[ 590-2810]  ...
   ```
   - 앞 숫자: 현재 raw 값 (0~4095)
   - `[min-max]`: 부팅 이후 최소/최대값
   - 각 PC 전원을 켜고/끄면서 (또는 LDR 을 손으로 가렸다/뗐다 하면서) 채널별로 **ON raw** 와 **OFF raw** 를 기록한다.
4. 채널별로 값을 계산해서 코드에 넣는다.
   - `THRESHOLD = (ON raw + OFF raw) / 2`
   - `HYSTERESIS = (ON raw - OFF raw 차이) / 4` 정도. 차이가 크면(예: 1000 이상) 그냥 200.

   예시: ON 2900, OFF 600 -> THRESHOLD 1750, 차이 2300 -> HYSTERESIS 200

   ```cpp
   const int THRESHOLD[NUM_CH]  = {1750, 1700, 1800, 1650, 1900, 1750};
   const int HYSTERESIS[NUM_CH] = { 200,  200,  200,  150,  200,  200};
   ```

   기록용 표 (보고서에 그대로 붙여도 됨):

   | PC | ON raw | OFF raw | THRESHOLD | HYSTERESIS |
   |----|--------|---------|-----------|------------|
   | PC1 | | | | |
   | PC2 | | | | |
   | PC3 | | | | |
   | PC4 | | | | |
   | PC5 | | | | |
   | PC6 | | | | |

5. `CALIBRATION_MODE = false;` 로 되돌리고 다시 업로드한다.
6. 2초마다 나오는 표에서 PC 를 켜고 끌 때 `ON/OFF` 가 맞게 바뀌는지 확인한다.

### 히스테리시스 동작

- OFF 상태 -> raw 가 `THRESHOLD + HYSTERESIS` 이상이 되면 ON
- ON 상태 -> raw 가 `THRESHOLD - HYSTERESIS` 이하가 되면 OFF
- 그 사이 값에서는 이전 상태를 유지하므로 경계에서 깜빡거리지 않는다.
- (`BRIGHT_MEANS_HIGH = false` 이면 방향만 반대)

---

## 6. 일반 모드 시리얼 출력 예시

```
[42 s]
 ch  | pin | raw  | state | field
-----+-----+------+-------+------
 PC1 |  32 | 2870 | ON    |  1
 PC2 |  33 |  612 | OFF   |  0
 PC3 |  34 | 2910 | ON    |  1
 PC4 |  35 |  580 | OFF   |  0
 PC5 |  36 |  640 | OFF   |  0
 PC6 |  39 | 2795 | ON    |  1
Wi-Fi: 연결 (RSSI -58 dBm) | 마지막 업로드: 성공 (entry #123)
```

---

## 7. ThingSpeak 업로드 확인

1. 시리얼 모니터에 `업로드 성공 (entry #N)` 이 나오는지 본다. N 은 업로드할 때마다 1씩 증가.
2. ThingSpeak 채널 > **Private View** 에서 field1~6 그래프를 확인한다. 값은 **0 또는 1** 만 있어야 한다.
3. 업로드 주기는 **20초**. ThingSpeak 무료 계정은 **최소 15초** 간격이 필요하므로 `UPLOAD_INTERVAL_MS` 를 15000 아래로 줄이지 말 것.
4. 실패 시 시리얼에 HTTP 코드와 응답 일부가 출력된다.
   - `HTTP 200, 응답 "0"`: ThingSpeak 가 거부함. 주기가 너무 짧거나 Write Key 가 틀림.
   - `HTTP -1` 등 음수: 서버 연결 자체 실패 (인터넷 없음, DNS 문제 등).
   - `건너뜀 (API 키 없음)`: `secrets.h` 의 키가 비어 있음.

---

## 8. 개인 W4 보고서 증거 (마감: 11/16(월) 23:59)

다음 3가지를 `W04/증거/` 폴더에 모아 두자.

- [ ] **배선 사진**: 브레드보드 + ESP32 + LDR 6개, 3.3V/GND/GPIO 연결이 보이게
- [ ] **시리얼 표 캡처**: ON/OFF 표 + `업로드 성공 (entry #N)` 줄이 함께 보이게
- [ ] **ThingSpeak 스크린샷**: field1~6 그래프에 0/1 값이 찍힌 화면

보정 기록표(5장)도 같이 넣으면 좋다.

---

## 9. 보안 주의

- `secrets.h`, Wi-Fi 비밀번호, ThingSpeak API 키는 **카카오톡, Git, 발표 슬라이드, 주간 보고서 어디에도 올리지 않는다.**
- 캡처할 때 시리얼 모니터나 ThingSpeak **API Keys 탭**이 찍히지 않도록 주의.
- 코드를 공유할 때는 `secrets.example.h` 만 공유한다. (Git 을 쓴다면 `.gitignore` 에 `secrets.h` 가 들어 있는지 확인)
- 키가 노출됐다면 ThingSpeak 에서 **Generate New Write API Key** 로 바로 교체.

---

## 10. 팀 역할 분담

| 팀원 | 담당 | 마감 |
|------|------|------|
| 경연 | ESP32 펌웨어 (이 스케치), 보정, 업로드 확인 | 11/16 (W4 개인 보고서) |
| Wasiun | LDR 6개 + 10kΩ 6개 준비, 물리 프로토타입 제작 지원 | 11/14(토) |
| Argen | 대시보드: field1~6 = PC1~6, field7 = 온도, field8 = 소리 | 11/17 |

---

## 11. 문제 해결

| 증상 | 확인할 것 |
|------|-----------|
| Wi-Fi 연결 실패 | ESP32 는 **2.4GHz 만** 지원 (5GHz 불가). SSID/비밀번호 오타, WPA2-Personal 인지 확인 (학교 WPA2-Enterprise 는 안 됨). 핫스팟이면 2.4GHz 호환 모드로. |
| raw 값이 0 또는 4095 에 고정 | 선 빠짐, 핀 번호 확인 (32/33/34/35/36/39), 3.3V/GND 연결 확인, 10kΩ 가 빠졌는지 확인. |
| raw 값이 거의 안 변함 | LDR 이 LED 를 정확히 덮고 있는지, 주변광이 너무 센지 확인. 검은 테이프나 수축튜브로 LDR 주변을 가리면 차이가 커진다. |
| ON/OFF 가 반대로 나옴 | 배선 방향 확인 후 `BRIGHT_MEANS_HIGH` 값을 바꾼다. |
| ON/OFF 가 계속 깜빡임 | 해당 채널 `HYSTERESIS` 를 키우거나 보정을 다시 한다. |
| 업로드 실패 | 주기 15초 미만(`UPLOAD_INTERVAL_MS`), Write Key 오류, 인터넷 연결 확인. 시리얼의 HTTP 코드 참고. |
| 핀을 출력으로 쓰고 싶음 | GPIO 34/35/36/39 는 **입력 전용**이라 출력(LED 등) 불가. 다른 핀을 쓸 것. |
| ADC2 핀(예: 25, 26, 27)을 쓰면 값이 이상함 | Wi-Fi 켜진 상태에서 ADC2 는 사용 불가. 반드시 ADC1 핀만. |
