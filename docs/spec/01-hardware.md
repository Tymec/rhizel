# Rhizel — Hardware Spec

> Status: DRAFT v0.4 (v0.3 adds the core board + carriers, §1a, and the battery pot node, §2a; v0.4, M2: entity names match 03 §3). Part numbers are recommendations. The node firmware lives outside this repo; this spec, [02](02-firmware.md) and [03](03-mqtt-protocol.md) are its contract. Anything marked ⚠ needs bench verification. Water-safety hardware requirements live in [06](06-water-safety.md); this doc implements them.

## 1. Common to all nodes

| Item | Spec |
|---|---|
| MCU | **Core board** (§1a) with an **ESP32-S3-MINI-1** module (≥ 4 MB flash for dual OTA partitions). Bench builds and phase-1 unit nodes may use an ESP32-WROOM-32E DevKitC (pinout §2–3) until the core board exists. |
| Carrier | The core board plugs onto a **carrier** per role (§1a). Until then: a screw-terminal breakout shield. No dupont wires in the final build. |
| Power | Low voltage only: 5 V from one shared 5 V supply on the rack (or individual USB chargers), or a **LiPo cell** on battery pot nodes (§2a). **No 230 V inside any Rhizel enclosure** (D8). Water-mover nodes get 12 V DC plus a buck converter to 5 V. |
| Status indicator | Status light, **required on every node from M5** (05 M5). On the core board it's a **discrete RGB LED** on three RTC GPIOs, so the ULP coprocessor can blink it while the main CPU sleeps (§2a, FW-PWR-03). No WS2812 on the core: one draws ~0.6 mA even when dark. Until the core board exists, phase-1 unit nodes use the DevKit's onboard LED (or a WS2812, pinout §2.4) and the web UI. |
| Button | On the core board: its own button on an RTC GPIO (§1a). On DevKit builds: the DevKit's **BOOT button (GPIO0)** works as the user button after boot (short = ack, 10 s = re-provision). An **external button on GPIO27** (on the enclosure or mounted outside it) is **required on every node with a safety-bus port** (rack, satellite, circulator, doser, exchanger): it acks a latched trip locally (WS-BUS-07) and confirms cap raises (FW-SAFE-08). On the rack node it also does the maintenance double-press. Optional on phase-1 unit nodes. |
| ADC | **ADS1115** at **3.3 V**, I²C, 0x48. The internal ADC is not used for chemistry. |
| Safety bus port | **Required on nodes with a water mover or a leak or overflow sensor** (rack, satellite, circulator, doser, exchanger): 2 × GX12-3 with an opto-isolated reader (PC817) + a **PhotoMOS trip switch** (pinout §4; a plain PC817 can't reliably sink the loop current) (06 §4.2). Phase-1 unit nodes leave it out (GPIO 13/35 reserved). **A unit node fitted with a leak probe must also fit the bus port and the external button.** Otherwise its probe is wired to the rack node instead. |
| Probe connectors | **Default: none.** Probes run through cable glands to screw terminals, and a container is detached by sliding its probes out of the lid holders. GX12 plugs are an optional upgrade. |
| Enclosure | Junction box (IP54+), mounted **above the water lines** of the shelf it serves, glands facing down (drip loops on every cable). Pot nodes have their own printed case (§2a). |

## 1a. Core board + carriers

One small **core board** is made in quantity and used by every role. Role-specific hardware lives on a **carrier** board that the core plugs onto through pin headers. A pot node (§2a) is a core board on its own, with a battery.

| On the core board | Spec |
|---|---|
| MCU | ESP32-S3-MINI-1 module (not a DevKit). The S3, not the C3: a carrier needs more free GPIOs than the C3 has. |
| USB-C | Power, charging and flashing (native USB). VBUS goes through a divider to an RTC GPIO, so **plugging in wakes the node** (FW-PWR-02). |
| Battery section *(fitted on pot nodes only)* | LiPo charger with an **NTC input** on the cell (TP4056 class with its TEMP pin used, or a power-path charger such as the BQ24074): no charging above ~45 °C, which a case in direct sun can reach. Only cells with a built-in protection circuit (PCM). |
| Regulator | Low-quiescent LDO, **≤ 5 µA idle, ≥ 500 mA** (ME6211, RT9080 or HT7833 class). Never an AMS1117 (~5 mA idle). 220–470 µF bulk capacitor at the module for the Wi-Fi current peaks. |
| Battery reading | Divider from the cell to an ADC1 pin, switched on only while reading (FW-PWR-04). |
| 32.768 kHz crystal | Keeps time in deep sleep for quiet hours and scheduled wakes (FW-PWR-03). |
| Status light | Discrete RGB LED (common cathode, high-efficiency, a few mA per colour) on 3 RTC GPIOs. |
| Button | On an RTC GPIO, so it wakes the node. It is the node's user button **and** its external button (§1). The button line is on the carrier header, so a carrier build wires a panel button on the enclosure in parallel. |
| Sensor ports | **2 × JST-PH 4-pin** and **1 × Qwiic/STEMMA QT** (JST-SH 4-pin, I²C), below. Every pot sensor plugs in here, so nodes are interchangeable and new sensors need no new board. |
| Switched sensor rail | One high-side switch powers every port and the Qwiic port only during a reading. |
| Carrier header | 3V3, 5 V in, GND, I²C, the button line, a carrier-ID analog pin, one spare analog pin and 7 direct GPIOs. Pins and power paths: pinout §6. |

**Sensor ports (JST-PH 4-pin):** switched 3.3 V, GND and two signal lines, A and B, on pins that are both ADC-capable and able to wake the node, so any port takes any sensor (pin order and GPIOs: pinout §6): a capacitive moisture probe on A, a DS18B20 on B (4.7 kΩ pull-up on the board), a float switch on A or B. A level switch can also wake the node when it changes (FW-PWR-02), with a ≥ 1 MΩ pull-up so a closed switch draws ~3 µA. The Qwiic port follows the standard pinout (GND, 3V3, SDA, SCL) on the same I²C bus as any built-in sensors.

**Carriers.** The core is the same everywhere; the carrier makes the role:

| Carrier | Adds |
|---|---|
| none (pot node) | Battery section fitted, built-in SHT40 + VEML7700 (§2a) |
| `unit` (DWC, Eurobox) | 5 V for the PH-4502C and XKC-Y25, ADS1115, pH divider, EC supply gate, the isolation option (§2), safety-bus port (reserved, §1), and its own **level connectors** for the two XKC-Y25 (5 V supply, output pulled up to 3.3 V into header GPIOs): the core's ports carry only 3.3 V. The DS18B20 uses a core port. |
| `rack`, tower/`circulator`, `doser`, `exchanger` (later) | Their §3–4 parts: safety bus, buzzer, dimming, 12 V buck, MOSFET pump outputs with the hardware AND interlock. A carrier that needs more outputs than the header has puts slow ones on I²C (e.g. a PCA9685 for the dimming PWM). **Safety-bus sense/trip and pump gates always use direct GPIOs.** |

Each carrier has an **ID resistor** on the carrier-ID pin. The firmware profile is still chosen at build time (D5). At boot the node checks the ID against its profile, and a mismatch → `SAFE_HOLD` with a fault (FW-BOOT-05), so an image can't drive a carrier it wasn't built for.

## 2. Unit node — one per reservoir

**Budget sensor policy (D11):** cheap boards everywhere, plus a handheld pH/EC pen as the reference to check them weekly. The one exception is EC on the high-EC reservoirs, because the cheap board physically can't read fruiting-level EC.

| Entity | Part | Interface | Notes |
|---|---|---|---|
| `water_temp` | DS18B20, waterproof, stainless | 1-Wire, 4.7 kΩ pull-up | Also used for EC temperature compensation |
| `ph` | **PH-4502C** + BNC probe (budget) | ADS1115 A0 via **10 kΩ / 20 kΩ divider** (×0.667), gain ±4.096 V | Zero the offset with BNC shorted ⚠. Probe lasts ~6–12 months. Recalibrate every 2–4 weeks (reminders). |
| `ec` (low-EC reservoirs ≤ 1.8 mS/cm: seedlings, light feeders) | Generic "TDS Meter V1.0" (Gravity SEN0244 clone) | ADS1115 A1 | Range ≈ 0–2 mS/cm. Good enough for crops whose target stays below ~1.8. |
| `ec` (high-EC reservoirs: fruiting crops) | DFRobot DFR0300 Gravity EC V2 (K=1, 0–20 mS/cm) or equivalent K=1 board | ADS1115 A1 | A modest upcharge over the generic board. Without it the reading saturates right in the range you care about. |
| `tds` | *(derived)* | — | EC × factor (0.5 / 0.7) |
| `level_low` | XKC-Y25-NPN, non-contact | GPIO, 10 kΩ pull-up to 3.3 V | **Mounted on the outside of the container wall** (D13). No hole needed. Works through ≲ 20 mm non-metallic walls ⚠ (verify on each container type, e.g. a black HDPE bucket and a PP box; check that roots touching the inner wall don't false-trigger). |
| `level_critical` | XKC-Y25-NPN | GPIO | At the "roots/stones exposed" line |
| `level_high` *(required only if filled automatically)* | XKC-Y25-NPN | **Wired to the filling addon's node** (WS-STP-03), not to the unit | Below the max-fill mark |
| `air_temp`, `air_rh` *(optional)* | SHT31/SHT40 | I²C | Only if this unit sits away from the rack |

**Level sensor placement:** `level_low` and `level_critical` are fixed on the wall at the **established-plant** marks (LOW = top-up line below NORMAL, CRITICAL = roots/stones exposed). They are not moved per growth stage. The SEEDLING stage, when the water must still touch the net pot, is covered by a stage-based care task (04 §4a) instead of a third sensor. With continuous level (M8), per-stage thresholds become server config and this gap closes.

**EC excitation** is powered from a GPIO through a small P-MOSFET/load switch so it's only on during the measurement window (02 §4).

**pH/EC interference ⚠:** switching the EC board off may not be enough. Its electrodes, and a grounded DS18B20 sheath, can still give the solution a path to the shared ground, which shifts the pH reference. Test this at M1. If pH wanders, isolate the pH front end (isolated 5 V DC-DC + an I²C isolator such as the ISO1540, or an isolated pH board).

**Probe placement:** pH, EC and temperature probes ≥ 10 cm apart, held in a lid-mounted probe holder (no cable glands below the waterline). Air stones not directly under the pH bulb.

## 2a. Pot node — one per pot (battery)

A core board (§1a) on its own, with a LiPo cell, in a small printed case. It serves the passive types: `soil_pot`, `hydroculture` (LECA), `kratky` and `water_culture` (07 §2). It moves no water and has no safety-bus port, so it never changes a system's water-risk level. pH and EC are **not** pot-node sensors: a passive container that needs them gets a unit node (§2), because the chemistry front end needs 5 V, warm-up time, a wet probe and regular calibration, which a battery node can't give.

**Built-in sensors** (in or on the case, not plugged in):

| Entity | Part | Notes |
|---|---|---|
| `air_temp`, `air_rh` | SHT40, I²C | In its **own vented pocket**, separated from the electronics (mill slots around it in the PCB), vent facing down. Inside a closed case it would read the case's heat and trapped moisture. |
| `light` | VEML7700, I²C (lux) | Behind a clear window facing up, at a fixed angle that's the same on every node. Lux is a rough stand-in for plant light, good for "too dark" and "too much sun"; a rim-mounted node sits below the leaves and reads low. |
| `battery` | Cell divider (§1a) | %, V. `battery_low` alert at 20 % (04 §4). |

**Sensors per medium** (plugged into the ports; the preset chosen at adoption says what each one means):

| Medium | Port A | Port B | What the app does with it |
|---|---|---|---|
| Soil | Capacitive moisture probe (v1.2 type), sensor-rail powered, edges sealed | *(optional)* DS18B20 soil temperature | Watering task becomes "water when dry" (05 MG). Dry/wet calibration per probe, done in setup mode (FW-PWR-02) and stored on the node; uncalibrated values are published as `uncalibrated` (FW-CHEM-05). Buy probes from 2–3 sellers and keep the ones that read stably: many clones have the wrong regulator or a missing resistor. |
| Hydroculture (LECA) | `level_pot` from the pot's own **float indicator**: a small magnet (e.g. 3 × 2 mm neodymium) on top of the indicator rod, a reed switch or a µA hall switch (e.g. DRV5032) on the outside of the indicator tube at the rod's MIN height | — | "Reached MIN at 14:20" → the refill task is due after the pot's rest days (04 §4a). Nothing new in the water or the gap between the pots. Measure the rod's travel per pot first ⚠. |
| Kratky | `level_pot`: float switch at the roots-dry mark | DS18B20 water temperature | Refill task due now. Warm still water is the main root-rot risk, so water temperature gets the Q6 alert bands. |
| Water culture (jar, vase) | `level_pot`: float switch at the top-up line | DS18B20 water temperature | Top-up task. The water change stays a time-based care task. |

**Level sensing on pot nodes uses float switches** (reed type, zero power, works at 3.3 V), not the XKC-Y25: the XKC needs 5–24 V, which a LiPo can't give without a boost converter. The roots, biofilm and air-stone bubbles that make floats unreliable in DWC (D13) don't apply to passive pots, so floats are fine here. DWC and every other unit-node vessel keep the XKC-Y25 (§2). The pot node's float is always called `level_pot` (the pot type gives it its meaning: MIN on hydroculture, roots-dry on Kratky, top-up line on water culture), not `level_low`/`level_critical`, so they make care tasks due and never raise the `level_low`/`level_critical` alerts (04 §4, 06 WS-DET-04).

**Case and mounting.** A printed case (PETG or ASA: PLA softens in sun) with **one back plate and swappable mounts**: a rim clip (2–3 sizes, or sprung, for 2–10 mm rims), a pole/support clip (C-clip or a strap slot for 8–30 mm stakes and moss poles), a **stake** that carries the case and runs the probe cable down into the pot, and a replaceable tape pad (VHB, for smooth pots only). The light window must not be blocked by the mount.

**Splash-proof, not waterproof** (≈ IPX4). The case never touches water, but watering splashes, misting and 60–80 % RH reach it: nothing open on top (the light window glued or press-fit, the top edge overhanging like a roof); USB-C (with a rubber flap), the probe cable (with a drip loop) and the SHT40 vent face down; a small drain hole at the lowest point; conformal coating on the PCB, except the SHT40, the light window and the connectors.

**Battery life** (flat LiPo pouch, 80 % of capacity usable before brown-out under Wi-Fi peaks; 0.05–0.1 mAh per wake with fast reconnect, plus the node's wait of up to 2 s for the server's `set_attention` answer, ~25 µA asleep including the ULP status blink):

| Cell | Size, about | Every 1 h | Every 3 h (default) |
|---|---|---|---|
| 150 mAh | 30 × 20 × 4 mm | 1.5–2.5 months | 3–5 months |
| 300 mAh | 35 × 20 × 5 mm | 3–5 months | 7–10 months |
| 500 mAh | 40 × 30 × 5 mm | 5–8 months | about 1 year |
| 1000 mAh | 50 × 34 × 6 mm | 10–18 months | 1.5+ years (self-discharge) |

Recommended: **300–500 mAh at the 3 h default**. Weak Wi-Fi (retries) can double the energy per wake. ⚠ Measure the real per-wake charge and sleep current on the bench and correct this table.

## 3. Rack node — one per rack (no mains)

| Entity | Part | Interface | Notes |
|---|---|---|---|
| `leak_tray_*`, `leak_t2_*` | Leak probes, resistor-coded so open-circuit is detected (WS-DET-03) | ADS1115 or GPIO + comparator | One per tray low point + per T2 containment. **Every tray and T2-containment probe is wired to the rack node**, so maintenance mode is enforced there (WS-MNT-01). The first ADS1115 takes 4 channels (e.g. 3 trays + floor). **Every probe after that goes on a 2nd ADS1115 at 0x49** (ADDR → VDD). |
| `leak_floor` | Same | same | Floor sentinel outside the trays (WS-DET-02) |
| `buzzer` | Active piezo ≥ 85 dB, 5 V via transistor | GPIO | Critical alerts only (WS-NOI-05) |
| `room_climate` | SHT31/SHT40 | I²C | + VPD (derived) |
| `rtc` | DS3231 (**required** on the rack node) | I²C | Light schedule survives without NTP |
| `light_dim` | Isolated PWM → 0–10 V into the main light driver's dimming input (RJ11 or 0–10 V wires) ⚠ | GPIO (LEDC PWM) | Pinout must be confirmed with a multimeter. RJ11 grow-light ports usually carry DIM+/DIM− (0–10 V), often with A/B for daisy-chaining. Dimming can't fully turn the panel off (min ~10%), so on/off stays with the plug. **Never connect or disconnect the panels while the driver is powered.** |
| `safety_bus` | Bus **master** (06 §4.2) | — | Supplies the loop. Re-powers it after its own latch is cleared (WS-BUS-07); it reads healthy only once every member's source latch is cleared too. |
| `light_*`, `air_pump` (proxied) | **Smart plug with a local API and power metering**, one per load. Model not fixed (D8). Candidates: Shelly Plug S Gen3 / Plus Plug S (HTTP RPC), Nous A1T (Tasmota HTTP). | Local HTTP from the rack node, MQTT to the server | See below |

### Smart plug configuration (D8)
What each plug must do. The setting names differ per brand.

| Plug | Power-on state | Auto re-enable | Own backup schedule | Owner |
|---|---|---|---|---|
| Air pump | `on` | **on 15 min after any off** (local fail-safe). Shelly: `auto_on` 900 s. Tasmota: `PowerOnState 1` + a rule that starts a 900 s `RuleTimer` on `Power1#State=0` and switches back on when it fires. | — | Rack node proxies it. Power < threshold → `air_pump_not_running`. |
| Each light group | `off` | — | **Yes: a schedule on the plug itself that turns it off ~30 min after the photoperiod ends** (Shelly schedule / Tasmota `Timer`). It's a backstop, so a crashed rack node can't leave the light on all night. Only the "off" lives on the plug. "On" stays with the rack node, so dimming ramps and the bus-trip rule keep working. | Rack node runs the schedule (RTC-backed). It turns the light off only when the **floor sentinel** trips (best-effort, WS-BUS-02); tray leaks don't touch the lights. After the trip clears, the light **returns to its schedule**. The server keeps the plug's backstop time in sync whenever the schedule changes. |

The rack node talks to the plugs **directly over local HTTP** (Shelly: `Switch.Set` / `Switch.GetStatus`; Tasmota: `cm?cmnd=Power`), so light and pump control depends on Wi-Fi only, not on the broker or server. It re-exposes them as Rhizel entities (`light`, `light_power`, `air_pump`, `air_pump_power`), so the server never needs plug-specific code. ⚠ Give the plugs static DHCP leases.

**Mains hygiene:** one power strip, on the top shelf, protected by a **30 mA RCD**: the one in the home's fuse box if it has one (look for "30 mA"/"ΔI" + a T test button), otherwise a plug-in RCD adapter. Cable drip loops. Nothing mains-powered sits in a tray or on the floor next to one.

### 3.1 Light frame & light groups
- **Frame:** a freestanding, heavy-duty garment rack (or a similar wheeled frame) beside or over the shelving, with the panels hung on **adjustable ratchet hangers + a safety cord** (WS-PRV-09). No drilling. Height is adjusted per growth stage.
- **Light groups** (07 §1) are the generic model. Each group = 1 smart plug + optionally 1 dimming channel + 1 schedule. The rack node supports **up to 4 dimmed light groups** (4 LEDC PWM → 0–10 V outputs). Plug-only groups (no dimming) don't use a PWM channel.
- **Dimming is a fixture capability:** `dimming: none | 0_10v` (later `pwm`, …). The server always commands `dim_pct`, and the rack node translates it into the fixture's signal. A fixture with `none` is switched by its plug and schedule only. A new light is a new fixture in the UI, not new code.
- **Why more than one group in phase 1:** a fixture can only hang at one height. Tall fruiting plants (e.g. an indeterminate tomato at 1.5–2 m, a chilli at ~1 m) need a strong light that can rise with them. Short crops (~20 cm canopy) would be 1 m+ below it. So the tall plants share the strong light, and short plants get a small light close above them.

| Group | Fixtures | Serves | Plug | Dimming | When |
|---|---|---|---|---|---|
| `lg_main` | One strong LED, ~200 W real power, with 0–10 V (or RJ11 0–10 V) dimming, never app-only dimming. Its footprint must cover the tall plants' trays. | Tall plants (e.g. fruiting crops) | Smart plug | 0–10 V, **verified at M3**; plug-only if the fixture has no usable input | Phase 1 |
| `lg_short` | A small LED (~30–60 W real power, panel or 1–2 bars) | Short crops (e.g. strawberries, herbs) | Smart plug | Plug-only is fine; 0–10 V if it has it | Phase 1 |
| `lg_floor` | Vertical LED bar on a floor tripod | A tall plant off the rack | Smart plug | — | Later |
| `lg_tower` | Vertical LED bars around the tower (e.g. 4 × 30–45 W bars, 120–150 cm long, IP65, with a 0–10 V dimmable driver) | Tower | Smart plug | 0–10 V if the driver supports it | M7 |

- **Tall plants:** container + plant + the gap to the light can be taller than a garment-rack frame, so the tall plants' containers go on the **lowest level** (floor tray or bottom shelf) with the strong light on the frame above them, not above a rack shelf. Training tall plants: [grow/04](../grow/04-crops.md).

- Buy dimmable fixtures with **0–10 V or RJ11 dimming**, never "app-only" (Wi-Fi/Bluetooth) dimming, so they fit the same light-group model.
- Vertical tower bars hang from a ring or cross-bar on the frame around the tower, or clamp to the rack posts. Placement is set in the UI and assumed to be ≈ 15–30 cm from the tower surface.

## 4. Water-mover nodes (circulator, doser, exchanger) — common rules

| Item | Spec |
|---|---|
| Pumps | 12 V DC only. Brushless for circulation (quiet). Peristaltic for dosing. Diaphragm or brushless for exchange. |
| Switching | Logic-level N-MOSFET (e.g. IRLZ44N / AO3400 class) + flyback diode, **gate pull-down** so pumps stay off when the MCU is in reset |
| Hardware interlock ⚠ | The pump MOSFET gate goes through an AND with the safety-bus "OK" signal, so even firmware bugs can't run a pump while the bus is tripped |
| Verification | Flow sensor (YF-S201 / YF-S401 for small flows) on litre-scale pumps |
| Local sensors | Whatever WS-STP-03/04/05 need for this node, wired directly. A leak sensor inside an addon (e.g. an exchanger's `leak_base`) is never in a maintenance scope: it always trips normally (WS-MNT-01). |

## 5. Plumbing & air

- Air: 4/6 mm silicone line, a check valve on every line, needle valves to balance. Pump above the water lines, on foam.
- Don't dead-head pump outlets. Balance with the needle valves.
- No bottom grommets or sight tubes on DWC containers (D13). Draining is done with a hand siphon or pump (later: the exchanger).
- **Service port:** every lid gets one ~25 mm hole closed with a rubber bung. It's used for the drain siphon, refill funnel and dosing, and later as the entry point for doser and exchanger hoses. Lid layout: [grow/02](../grow/02-dwc-setup.md#lid-layout).
- Every container sits in its own tray (T1). Pumped systems sit in T2 containment.

## 6. Bill of materials

The GPIO maps and circuit blocks are in [hardware/pinout.md](../../hardware/pinout.md). Shopping lists for a concrete build are kept outside the repo; the parts named in this doc are examples that meet the spec.
