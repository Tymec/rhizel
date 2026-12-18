# Rhizel — Firmware Spec

> Status: DRAFT v0.4 (v0.3 adds battery nodes, §2a; v0.4, M2: pairing and entity names as in 03). Requirement IDs (`FW-xxx-nn`) are referenced from issues, tests and commits. Safety requirements `WS-*` from [06](06-water-safety.md) are binding on firmware.

## 1. Platform & structure

> The firmware lives outside this repo and this section describes its owner's implementation choices (toolchain, layout, libraries). The requirement tables from §2 on are the contract the server and the simulator follow.

- PlatformIO, Arduino-ESP32 core 3.x, C++17. **One codebase**, with environments per hardware profile (`env:pot`, `env:unit`, `env:rack`, `env:doser`, `env:exchanger`, `env:circulator`, …).
- A **profile** declares entities: id, driver, pins/bus, fail-safe state, interlocks.
- Layered design, so new hardware means a new driver plus a profile:

```
 profiles/   ─ which entities exist on this board
 drivers/    ─ DS18B20, ADS1115-pH, ADS1115-EC, XKC level, float/reed level, capacitive moisture,
               VEML7700, battery gauge, RGB status LED (ULP), leak probe, SHT4x, DS3231,
               smart-plug proxy (Shelly RPC and/or Tasmota HTTP, per plug model), MOSFET pump, peristaltic channel, flow meter, safety bus, buzzer
 core/       ─ entity registry, scheduler, interlock engine, job runner, config store (NVS),
               calibration engine, MQTT protocol, provisioning, OTA, time
```

- Candidate libraries: espMqttClient, ArduinoJson 7, OneWire + DallasTemperature, Adafruit ADS1X15, Preferences, WiFiManager, RTClib, Adafruit SHT4x.

## 2. Lifecycle

| ID | Requirement |
|---|---|
| FW-BOOT-01 | First boot (and setup mode): captive portal AP `rhizel-<id>` asking for Wi-Fi and a **setup code** (`rz1:<host>:<port>:<password>`; the MQTT user is the node's own id), with MQTT host, port, user, password and the POSIX TZ string as an advanced option. Also **Improv Wi-Fi over Bluetooth** (and over USB serial) with the Rhizel broker command `0xE0`, so the app can pair it without typing (03 §5). Stored in NVS. |
| FW-BOOT-02 | Node ID = `rz-<role code>-<last 3 MAC bytes hex>`, the role code being a short lowercase word (`unit`, `pot`, `rack`, `doser`, `exch`, …). It never changes. |
| FW-BOOT-03 | On every MQTT connect: publish `meta` (retained) and `status=online`. The LWT is `offline`. |
| FW-BOOT-04 | Report the boot reason as an event. |
| FW-BOOT-05 | **Self-check before arming** (WS-STP-06). Every safety sensor reads valid and the bus is healthy, otherwise the node stays in `SAFE_HOLD`: water movers are inhibited and the node reports why. On the core board (01 §1a) the self-check also reads the **carrier ID**: an ID that doesn't match the build profile → `SAFE_HOLD` with a `fault` (`carrier_mismatch`). |
| FW-NET-01 | Reconnect with backoff 1 s → 60 s. Safety and schedules never depend on connectivity. Battery nodes don't retry: FW-PWR-01. |
| FW-TIME-01 | NTP. The POSIX TZ string comes from provisioning (FW-BOOT-01) or `config/desired` (`tz`); e.g. `CET-1CEST,M3.5.0,M10.5.0/3`. The rack node falls back to DS3231. Without valid time, scheduled water-mover jobs don't run. |
| FW-OTA-01 | v1: ArduinoOTA with password. v2: server-pushed HTTP OTA. Dual partitions with rollback if MQTT isn't reached within 120 s. **OTA is refused while a job is running.** |
| FW-WDT-01 | Task watchdog. On reset every water mover is OFF (hardware pull-downs). |

## 2a. Battery nodes (pot node, 01 §2a)

A battery node spends almost all its time in deep sleep. It is never connected between wakes, so it only acts on **retained** topics (`config/desired`); non-retained `cmd` and `set` reach it only while it is awake (setup mode or on USB power).

| ID | Requirement |
|---|---|
| FW-PWR-01 | **Wake cycle:** wake → sensor rail on → read every entity → rail off → connect (saved channel + BSSID; static IP optional; **give up after ~10 s**, keep the readings with their time and send them at the next successful wake) → publish events (a `button_press` first) and states → read retained `config/desired` and apply it → **wait at most 2 s for the server's `set_attention`** (03 §3; no answer means sleep anyway) → publish `status=asleep` with the next wake time → disconnect cleanly → deep sleep. A clean disconnect doesn't fire the LWT; the server judges liveness from the interval (04 §4). The interval is `intervals.report_s`: default **10 800 s (3 h)**, allowed **60 s – 86 400 s**. A value outside it is rejected (`config_rejected`, `out_of_range`), and the firmware clamps to the range whatever it receives, so a bad value can never put the node to sleep for longer than a day. Time: NTP at most once a day (FW-TIME-01); the 32 kHz crystal keeps it between syncs. |
| FW-PWR-02 | **Wake sources:** the timer; the **button** (short press = a `button_press` event (03 §3), published first in the wake, kept with its time and sent at the next successful wake if the connect fails; the server decides what it means (04); hold 3 s = **setup mode**, awake and connected for 5 min to take `cmd`, config and OTA; hold 10 s = re-provision as on every node, 01 §1); **USB power** (VBUS sense): the node stays awake and connected while powered; and optionally a **level switch** on a port, re-armed for the opposite level before each sleep, so a level change is reported when it happens. Quiet-hours boundaries are scheduled timer wakes (FW-PWR-03). |
| FW-PWR-03 | **Status light while asleep:** the ULP coprocessor blinks the RGB LED (~20 ms every 5 s) in the colour of the current attention state (the colour from the last `set_attention` the node received, 03 §3), while the main CPU sleeps. It blinks **until addressed**, meaning until the cause is dealt with, never muted (05 M5): the button (the server logs the care its preset says, e.g. "just watered"), the condition clearing at a later reading, or an `attention_ack` in `config/desired` (03 §3) that the server sets when the matching care task is done in the app, picked up at the next wake. If a later reading still shows the condition (e.g. the soil is still dry after "just watered"), the blink starts again. The node schedules extra timer wakes at the start and end of quiet hours (time kept by the 32 kHz crystal) to stop and restart the blink. Battery nodes have no safety states, so nothing on them overrides quiet hours. |
| FW-PWR-04 | **Battery:** read the cell once per wake (divider switched on only for the reading) and publish `battery` (%, V). At empty (below ~3.4 V at rest) the node publishes once and then sleeps with no timer until USB power wakes it, to protect the cell. |
| FW-PWR-05 | **OTA on battery** only while on USB power or in setup mode with the battery ≥ 50 %. Never on a timer wake. |

## 3. Sampling & publishing

| Entity | Sample | Filtering | Publish |
|---|---|---|---|
| `water_temp` | 10 s | — | Δ ≥ 0.1 °C or 60 s |
| `ph`, `ec`/`tds` | 60 s cycle (§4) | 15 samples, trimmed mean | every cycle |
| `level_*` | 1 s | 5 s debounce | on change + 5 min heartbeat |
| `leak_*` | 50 ms poll + interrupt | 2 consecutive wet reads (≤ 100 ms debounce; the 100 ms stop budget in WS-STP-01 starts after it) | on change, immediately |
| `room_climate` | 30 s | — | 60 s + VPD |
| `flow_*` | pulse counter | 1 s window | 5 s while running |
| proxied smart plug | 10 s poll | — | on change + 60 s |
| battery-node entities (`soil_moisture`, `air_temp`, `air_rh`, `light`, `water_temp`, `level_*`, `battery`) | once per wake (FW-PWR-01) | moisture: median of 5 reads | every wake; a level switch set up as a wake source also publishes on change |

Every value carries a quality flag: `ok`, `warming_up`, `uncalibrated`, `stale`, `out_of_range`, `fault`, `test`.

## 4. Chemistry cycle (unit)

```
1. EC supply OFF (default), wait 2 s     → 2. read pH
3. EC supply ON, wait 1 s                → 4. read EC + water_temp
5. EC supply OFF                         → 6. EC25 = EC / (1 + α(T−25)), TDS = EC25 × factor
```

| ID | Requirement |
|---|---|
| FW-CHEM-01 | EC excitation is powered only during steps 3–4. |
| FW-CHEM-02 | pH: 2-point (4.01 + 6.86/7.00) plus optional 9.18. Slope and offset are stored with a timestamp. Slope % reported (warn < 85%). |
| FW-CHEM-03 | EC: 1-point K (1.413 mS/cm) plus optional 2nd point. Stored with a timestamp. |
| FW-CHEM-04 | Calibration is a state machine driven by `cmd`. It waits for stability (σ below threshold over 10 s) before accepting a point. |
| FW-CHEM-05 | Uncalibrated values are published with `q=uncalibrated`, never hidden. |
| FW-CHEM-06 | **Pen-check offset:** the user enters a handheld pen reading in the UI. If the difference is > tolerance, the UI suggests recalibrating. Readings are never silently "corrected". |

## 5. Actuators, schedules, jobs

| ID | Requirement |
|---|---|
| FW-ACT-01 | Every actuator has a mode: `auto`, `on`, `off`, or `timed_override` (N minutes, then back to `auto`). |
| FW-ACT-02 | Light: on-time + duration, optional dim % and sunrise/sunset ramp (`light_dim`). |
| FW-ACT-03 | Air pump: 24/7 by default. Cycling is allowed only with off-period ≤ 15 min and duty ≥ 50%. Backed up by the plug's own 15 min re-enable (01 §3). |
| FW-ACT-04 | Circulating pumps (tower/NFT/RDWC): schedule as continuous, interval (on X / off Y), or night-off window. Flow verification is on whenever the pump is ON. |
| FW-ACT-05 | Min switch interval of 10 s per actuator. |
| FW-JOB-01 | **Jobs** are the unit of work for addons (`dose`, `drain`, `fill`, `change`, `top_up`, `prime`). A job has an id, state (`queued → running → done / failed / cancelled`), progress (ml or L), and a reason on failure. One job per water mover at a time. Each mover publishes its latest job, retained, on `rhizel/<id>/job/<mover>` (03 §3). |
| FW-JOB-02 | Every job checks the interlocks **before start and continuously while running**. Any interlock → immediate stop, `failed` with the reason. |
| FW-JOB-03 | Jobs are not resumed after a reboot. A job interrupted by a reboot is reported as `failed: reboot`. The server decides whether to retry. |
| FW-JOB-04 | Addon run levels (WS-VER-03): `simulate` (logs what it would do, pumps stay off), `confirm` (needs a per-job `approve` cmd), `auto`. Set by config, default `simulate`. |

## 6. Safety engine

```
                  local leak / overflow / bus trip
  ARMED ─────────────────────────────────────────────►  TRIPPED (latched)
    ▲                                                     • water movers OFF ≤ 100 ms
    │                                                     • trip the safety bus (if the source is local)
    │   all sources clear AND (button OR remote ack)      • buzzer (rack node only)
    └─────────────────────────────────────────────────    • alarm state retained on MQTT
                                                         
  SAFE_HOLD  ── boot self-check failed / sensor fault on a required interlock ── water movers inhibited
  TEST       ── guided sensor test (WS-VER-02): the tested sensor reports but doesn't latch; everything else stays armed
  MAINT      ── maintenance mode per scope (WS-MNT-*): that tray's leak trips the bus (non-latching, clears once dry ≥ 10 s)
                but doesn't sound the buzzer; timed, floor sentinel never muted, wet-on-exit → normal TRIPPED.
                TRIPPED takes precedence over MAINT: if another tray or the floor trips meanwhile, state = TRIPPED
                and the `maintenance` array stays present while any scope is active
  BUS_LOST   ── (member only) bus low but no local source: water movers off, jobs failed, NOT latched;
                back to ARMED once the loop has been healthy ≥ 5 s (WS-BUS-05)
```

| ID | Requirement |
|---|---|
| FW-SAFE-01 | Implements WS-STP-01…07 and WS-BUS-01…04. WS-BUS-05 and WS-BUS-07 are FW-SAFE-07 and FW-SAFE-04; WS-BUS-06 is FW-SAFE-10. It also owns WS-DET-06 on every water-mover node (circulator, doser, exchanger: run verification) and WS-DET-07 on the circulator (sump draw-down) and WS-ALR-02 (rack-node buzzer silence, 15 min, re-arms while wet). |
| FW-SAFE-02 | Interlocks are declared in the profile/config as data, e.g. `fill_pump: requires [level_high:dry, bus:ok, source.clean_empty:false]`. One engine evaluates them all, for every actuator, every loop. |
| FW-SAFE-03 | Hard caps (WS-STP-02) are kept in NVS together with the rolling 24 h counters. The counters survive reboots. |
| FW-SAFE-04 | A remote ack is accepted only when every source reads OK. A hit hard cap (WS-STP-02) is cleared the same way, by `safety_ack` with `{ "scope": "cap", "entity": … }`. There is no force flag. Ack scope follows WS-BUS-07: a **source member's** latch clears only by its own button, or a remote ack while all of its own sources read OK. The **master's** latch clears by the rack button, or a remote ack while all of the master's own sources read OK; the master then re-powers the loop. While a member still holds its own source latch, the loop stays low and the master shows TRIPPED. An ack at the master never clears a member's source latch. With the server down, each latched node needs its own button press. |
| FW-SAFE-05 | Test mode auto-expires after 10 min. |
| FW-SAFE-06 | Maintenance mode (WS-MNT-*) is run by the node that owns the tray probes, which is always the rack node (every tray and T2-containment probe is wired to it, WS-MNT-01). Addon-internal leak sensors are never in a maintenance scope. The timer runs locally and is stored in NVS, so a reboot can't leave a tray muted with no expiry. |
| FW-SAFE-07 | Bus latching follows WS-BUS-05: members latch only their own sources. The master latches every trip it sees while supplying the loop, persists the latch in NVS, and re-powers the loop after boot only if no latch is stored. After re-powering following an ack, a loop that a member still holds low shows TRIPPED but does not latch the master again; the master latches again only on a new trip after the loop has been healthy. **Exception:** a trip from a tray in maintenance mode is latched by neither the source nor the master; it clears once the probe reads dry for ≥ 10 s (WS-MNT-02). |
| FW-SAFE-08 | Cap raises (WS-STP-02) are held as *pending* until the node's **external button** (GPIO27 on DevKit builds, the core button on the core board; 01 §1, §1a) is pressed within 60 s. Lowering applies immediately. |
| FW-SAFE-09 | Lights (rack node): only a **floor-sentinel** trip turns the light plugs off. When the trip clears, every light group returns to its schedule (on if inside the photoperiod). |
| FW-SAFE-10 | The rack node learns its rack members from a `rack_peers` list in its `config/desired` (the server derives it from the rack assignment) and subscribes to their `job/+` topics (03 §1 ACL) and **refuses OTA and planned reboots while any of them reports a job in state `running`** (WS-BUS-06). Until it has that list, it refuses while it sees any retained `running` message on `rhizel/+/job/+`. Either way it ignores `running` jobs from nodes whose `status` is `offline` (stale retained jobs). |

## 7. Persistence (NVS)

Wi-Fi/MQTT creds, calibration and timestamps, applied config (+ rev), alarm latch (incl. the master's bus latch), maintenance-mode scopes + expiry, actuator modes, hard caps and 24 h counters, and doser channel calibration (ml/s). Writes are rate-limited.
