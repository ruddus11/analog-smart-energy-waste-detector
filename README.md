# Analog Smart Energy Waste Detector

A system for catching lab PCs that are left on after class. An LDR taped over a PC's power LED, a DS18B20 temperature sensor and a KY-037/KY-038 sound sensor are read by an ESP32 and uploaded to a ThingSpeak channel. A static web dashboard reads that channel and shows PC ON/OFF events, an after-class energy and cost estimate, and CSV export. It also has a serverless endpoint that can send a Telegram alert. A demo is deployed at https://team-analog-dashboard.vercel.app.

## Credits and roles

Team Analog, Embedded S/W & IoT course, five members. Roles are taken from the team's Week 3 project proposal.

| Member | Role in the proposal |
| --- | --- |
| Felix Marwuko | Team Leader / PM: schedule, system integration, debugging, permission from the professor |
| Wasiun Bin Zubair | Hardware Engineer: sensor wiring on the PCs, sensor placement |
| Choo Gyeong-yeon (repo owner) | Firmware Engineer: ESP32 code, Wi-Fi connection, data upload, LED alert. Also built the admin dashboard in this repository, working with Argen |
| Argen | Data & Cloud Engineer: ThingSpeak channels, dashboard, energy analysis |
| Hojimuord | Test & Evaluation: ON/OFF calibration, watt-meter test, Telegram alert |

This repository holds the firmware and the dashboard from Choo's working folders. The other members' deliverables (circuit diagram, setup photos, 7-day dataset, test report) are not included. The git history was written by Choo only.

## Tech stack

- Firmware: Arduino sketches for an ESP32 (ESP32 Dev Module, Arduino core 3.x) using OneWire and DallasTemperature, uploading to ThingSpeak over HTTP
- Dashboard: plain HTML, CSS and JavaScript with no build step, Chart.js loaded from a CDN
- Backend: Vercel serverless functions in `dashboard/api/` (`telegram-alert.js`, `telegram-status.js`)
- Tests: Node test files in `dashboard/tests/` (`*.test.cjs`)

## Repo layout

```
dashboard/                        static dashboard, api/ functions, tests/, usage guide (사용법.md)
firmware/Chootask/                main sketch (LDR + DS18B20 + sound -> ThingSpeak)
firmware/Chootask_DS18B20_fix/    variant of the main sketch with a DS18B20 fix; compiled, not yet tested on a board
firmware/esp32_wifi_test/         Wi-Fi and ThingSpeak connection test sketch
docs/ldr6-wiring.md               wiring and calibration notes from an earlier 6-channel LDR sketch (Korean)
```

Each sketch folder has the same name as its `.ino` file, as the Arduino IDE requires.

## ThingSpeak fields

The main sketch writes one sample every 20 seconds:

| Field | Content |
| --- | --- |
| field1 | DS18B20 temperature in deg C (skipped for a cycle if the sensor is not found) |
| field2 | LDR raw ADC value, 0 to 4095 (GPIO 32) |
| field3 | sound level, peak-to-peak ADC amplitude over 50 ms (GPIO 33) |

field4 (power in W) is not sent by the sketch. The dashboard uses an estimate when it is empty.

## Build and run

Firmware:

1. In the Arduino IDE, install the ESP32 board package (3.x) and the OneWire and DallasTemperature libraries.
2. In the sketch folder, copy `secrets.example.h` to `secrets.h` and fill in your Wi-Fi name, Wi-Fi password and ThingSpeak write key.
3. Select the board ESP32 Dev Module, open `Chootask.ino` and upload. Serial monitor is 115200 baud.

Dashboard:

```bash
cd dashboard
python3 -m http.server 8080
# open http://localhost:8080
```

Demo mode starts by default and needs no key. Live mode needs a ThingSpeak channel ID, entered under Settings (plus a read API key only if the channel is private). These are stored in the browser's `localStorage`, not in the repo. The Telegram functions read their token and chat ID from environment variables on the server (`process.env`), and the dashboard shows the alert without sending it when the after-hours simulation switch is on. See `dashboard/사용법.md` for the full guide (Korean, with an English section).

Tests (Node.js, no dependencies):

```bash
cd dashboard
node --test tests/*.test.cjs
```

On Node 22, `node --test tests/` does not work because it tries to load the directory as a module, so pass the glob. With the glob, all 99 tests pass.

## Team context

Course project for Embedded S/W & IoT. The ThingSpeak channel receives a sample every 20 seconds from the firmware, and the dashboard polls at the same interval by default.

## Secrets

No secrets are in this repository. Wi-Fi credentials and the ThingSpeak write key live in a local `secrets.h`, which is git-ignored. Only `secrets.example.h` with placeholders is committed. Telegram credentials are server environment variables.
