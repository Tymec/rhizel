# Node Pinout & Circuit Blocks (for the KiCad schematic)

> Status: DRAFT v0.2. §2–4 target the **ESP32-DevKitC WROOM-32E (38-pin)** for bench and phase-1 builds. §6 is the **core board** (ESP32-S3-MINI-1, 01 §1a) that replaces the DevKit. Firmware profiles use these same assignments, so change them here first.

## 1. ESP32 pin rules (why the map looks like this)
- **Avoid strapping pins** for anything that's pulled at boot: GPIO 0, 2, 5, 12, 15. GPIO 12 is especially bad, because high at boot = wrong flash voltage.
- **GPIO 6–11** = SPI flash. Never use them.
- **GPIO 34–39** = input-only, no internal pull-ups. They're good for opto and sensor inputs with external pull-ups.
- Use **ADC2 pins** (0, 2, 4, 12–15, 25–27) only digitally, since ADC2 doesn't work while Wi-Fi is on. All chemistry goes through the ADS1115 anyway.
- Water movers (later nodes) get **gate pull-downs**, so they're off while GPIOs float during reset (WS-STP-06).

## 2. Unit node

| GPIO | Function | Dir | Circuit |
|---|---|---|---|
| 21 | I²C SDA | io | ADS1115 (0x48), optional SHT40. The modules' own 10 k pull-ups to 3.3 V are enough. |
| 22 | I²C SCL | out | ″ |
| 4 | 1-Wire (DS18B20) | io | 4.7 kΩ pull-up to 3.3 V |
| 25 | EC supply enable | out | → high-side switch (§2.3). HIGH = EC board powered. |
| 32 | `level_low` | in | XKC-Y25-NPN output, 10 kΩ pull-up to **3.3 V** (the sensor itself runs on 5 V) |
| 33 | `level_critical` | in | ″ |
| 26 | Status LED data (optional) | out | → AHCT125 → WS2812B DIN (330 Ω series) |
| 0 | Button (onboard BOOT) | in | Already on the DevKit. Only read after boot. |
| 27 | External button (optional on phase-1 units; **required** on every node with a safety-bus port, 01 §1) | in | to GND, internal pull-up |
| 35 | Safety bus state (**reserved**, not fitted in phase 1) | in | PC817 #1 collector, 10 kΩ pull-up to 3.3 V (§4) |
| 13 | Safety bus trip (**reserved**, not fitted in phase 1) | out | → 330 Ω → PhotoMOS LED (§4) |
| 14, 16, 17, 18, 19, 23, 34, 36, 39 | spare | | e.g. optional leak probe → ADS A2, or more level switches |

| ADS1115 ch | Signal |
|---|---|
| A0 | pH (PH-4502C Po via divider) |
| A1 | EC (DFR0300 / TDS board analog out) |
| A2 | spare: optional local leak probe (§3.2 circuit). A unit node with a leak probe must also fit the bus port (GPIO 13/35) and the external button (01 §1); otherwise wire the probe to the rack node. |
| A3 | spare |

### 2.1 Power
- 5 V in (USB-C on the DevKit, or a 5 V screw terminal) → DevKit 5 V pin. The 3.3 V for logic comes from the DevKit's regulator (≤ ~500 mA budget, we use ~150 mA).
- **5 V rail:** PH-4502C, XKC-Y25 ×2, WS2812B.
- **3.3 V rail:** ADS1115, DS18B20, EC board (via the switch), SHT40, pull-ups.
- Bulk 100 µF + 100 nF at every module's supply pins, and 100 nF at the ADS1115.

### 2.2 pH input (PH-4502C)
```
 PH-4502C Po ──[10 kΩ 1%]──┬── ADS1115 A0
                           │
                       [20 kΩ 1%]      ratio 0.667 → 5.0 V max becomes 3.33 V
                           │           ADS gain ±4.096 V
                          GND
```
- The board's `To`/`Do` pins are unused.
- Zero the board's offset pot with the BNC shorted ⚠ (reads ~2.5 V before the divider).
- Keep the analog GND of the PH-4502C, ADS1115 and EC board in one star point.

### 2.3 EC supply gate (FW-CHEM-01)
```
  3.3 V ──┬───────────────── S
          │                  AO3401 (P-MOSFET)
       [100 kΩ]           G ─┤
          │                  D ──── EC board VCC (+100 nF, 10 µF)
          └─── G             
               │
            2N7002 drain        GPIO25 ─[1 kΩ]─ 2N7002 gate (100 kΩ to GND)
```
GPIO25 HIGH → 2N7002 on → AO3401 gate pulled low → the EC board gets power. Default (reset/LOW) = EC off.

### 2.4 Status LED
WS2812B on 5 V. Data from GPIO26 → SN74AHCT1G125 (powered at 5 V, OE tied to GND) → 330 Ω → DIN. 100 nF across the LED supply.

## 3. Rack node

| GPIO | Function | Dir | Circuit |
|---|---|---|---|
| 21 / 22 | I²C SDA / SCL | io | ADS1115 (0x48), SHT40 (0x44), DS3231 (0x68; its EEPROM is at 0x57) |
| 25 | `lg_main` dimming PWM | out | → opto dimming (§3.3) |
| 26 | 2nd dimmed light group (`lg_short` if its light has 0–10 V, else `lg_tower` later) | out | ″ |
| 18, 19 | light groups 3–4 (future) | out | ″ |
| 23 | Buzzer | out | → 1 kΩ → BC337/2N7002 → SFM-27 (−), SFM-27 (+) on 5 V |
| 16 | Status LED data | out | AHCT125 → WS2812B |
| 27 | External button (required: local ack (WS-BUS-07), maintenance double-press) | in | to GND, internal pull-up |
| 32 | Safety bus master enable | out | → loop supply switch (§4) |
| 35 | Safety bus loop sense | in | PC817 collector, 10 kΩ pull-up |
| 13 | Safety bus trip (local leak) | out | → 330 Ω → PhotoMOS LED (§4) |
| 34 | DS3231 SQW / INT (optional) | in | 10 kΩ pull-up |
| 4, 14, 17, 33, 36, 39 | spare | | |

| ADS1115 ch | Signal |
|---|---|
| A0 | `leak_tray_1` (bucket 1) |
| A1 | `leak_tray_2` (bucket 2) |
| A2 | `leak_tray_3` (e.g. a rect box) |
| A3 | `leak_floor` (floor sentinel) |

### 3.1 Power
5 V USB-C PSU → DevKit. The SFM-27 buzzer runs on 5 V. There is **no mains in the box**: the smart plugs are controlled over Wi-Fi.

### 3.2 Resistor-coded leak probe (WS-DET-03)
```
 3.3 V ──[47 kΩ]──┬──────── ADS Ax   (+100 nF to GND)
                  │
            ══ cable (optional GX12-2) ══
                  │
        probe:  ┌─┴─┐
                │   [100 kΩ]  ← soldered AT the probe, sealed in epoxy/heat-shrink
          screw A   │
          screw B ──┘   (screws ~5–10 mm apart, 1–2 mm above the tray floor)
                  │
                 GND
```
| State | Probe resistance | V at ADS | Firmware reads |
|---|---|---|---|
| Dry | 100 kΩ | ≈ 2.24 V | `dry` |
| Wet | ≲ 5–20 kΩ (water ∥ 100 k) | ≲ 1.0 V | `wet` |
| Cable cut / unplugged | ∞ | ≈ 3.3 V | **`fault`** |
| Short | 0 | ≈ 0 V | `wet` (fail-safe) |
Thresholds are set in firmware and confirmed at the M3 bench test with your tap water and nutrient solution.

### 3.3 Light dimming via RJ11 / 0–10 V (`lg_main`) ⚠
This circuit is generic for any driver with a 0–10 V input.
**Measure first.** With the driver powered and the panels connected (never hot-plug the panels!), find the 2 RJ11 pins (or the 2 dimming wires) that read ~10 V DC between them. Those are DIM+ / DIM−.
- **If DIM+ supplies ~10 V (most 3-in-1 dimmable drivers):** sink it with an optocoupler using PWM. This is isolated and needs no extra supply.
```
 GPIO25 ─[1 kΩ]─ PC817 LED ─ GND          PC817 C ── DIM+   PC817 E ── DIM−
 PWM ~1 kHz: duty 100% → opto fully on → DIM+ pulled to DIM− → minimum brightness
                         (invert in firmware: brightness = 1 − duty)
```
- **If DIM+ reads 0 V (the driver expects an external 0–10 V):** use the fallback PWM → 0–10 V module (needs 12–24 V supply) on DIM+/DIM−.
- Either way, **full off is done by the smart plug**. Dimming bottoms out at ~10%.

## 4. Safety bus — every node (block to bench-test at M3 ⚠)
3-wire daisy chain over GX12-3: `LOOP`, `BUS_GND`, `SHIELD/spare`. Two sockets per node (in/out). The last node gets a terminator plug (or the chain loops back to the master).

```
 MASTER (rack):  5 V ─[PTC 50 mA]─[switch, GPIO32]─[470 Ω]─── LOOP ───► … every node …
                                                    BUS_GND = rack node GND

 EVERY NODE (rack included), isolated from the node's own GND by optos:
   READ:  LOOP ─[1.5 kΩ]─ PC817#1 LED ─ BUS_GND          PC817#1 C → GPIO35 (10 k pull-up), E → node GND
          LED lit = loop powered = OK  → GPIO35 LOW = OK;  HIGH = TRIPPED (also when the cable is cut / no master)
   TRIP:  GPIO13 ─[330 Ω]─ PhotoMOS LED ─ GND             PhotoMOS output: one side → LOOP, other → BUS_GND
          (TLP222A / AQY212EH class: 60 V, ≥ 0.5 A, R_on ≤ ~2 Ω, LED ~6 mA)
          node shorts LOOP to BUS_GND → every READ LED goes dark → TRIPPED everywhere
```
- **Why a PhotoMOS, not a 2nd PC817 (fixed 2026-11-20):** to trip, the node must pull LOOP below the readers' LED threshold (~1 V) while sinking the master's current, (5 V − 1 V) / 470 Ω ≈ **8.5 mA**. A PC817 driven with ~2 mA from a GPIO only guarantees CTR × I_F ≈ 1 mA in the worst case (CTR rank A starts at 50–80%). LOOP would hardly move, and **the trip wouldn't reach the other nodes**. That fails the unsafe way. A PhotoMOS is a resistive switch (~2 Ω): at 10.6 mA LOOP drops to ~0.02 V, whatever part you get.
- Open questions for the bench (⚠): the loop current budget for N readers (≈ 2 mA each, 470 Ω + PTC from the master → about 6 nodes, so the master resistor may need to be ~220 Ω; recheck the trip margin if you change it), noise immunity over 2–3 m. The latch question is settled: the master latches in firmware + NVS, members only latch their own sources (WS-BUS-05).
- **M3 pass criteria:** trip from the node farthest from the master, with every reader connected. Every reader must see TRIPPED. Then pull each cable in turn: every downstream reader must see TRIPPED.
- Water-mover nodes (later): their pump MOSFET gate goes through an AND (e.g. 74AHCT1G08) of `GPIO_pump` and the inverted `GPIO35`, so the pump is cut in hardware (01 §4).

## 5. KiCad tips
- **One core board + a carrier per role** (01 §1a, §6 below). The core is identical everywhere and ordered in quantity (JLCPCB with assembly). Carriers hold the role's parts: the unit carrier has the ADS1115, pH divider, EC gate and the reserved safety-bus block; later carriers add the 12 V buck, MOSFET pump outputs and dimming. Order once the M1/M3 bench builds prove the circuits.
- Put the analog front end (pH divider, ADS1115, EC) on its own ground region, joined at one point.
- Label every connector with the entity ID it carries (`level_low`, `leak_tray_1`, …), so the schematic and the firmware profile read the same.

## 6. Core board — ESP32-S3-MINI-1 (01 §1a) ⚠ draft

### 6.1 S3 pin rules
- **Strapping pins** 0, 3, 45, 46: leave unconnected (GPIO0 only via the boot pad).
- **GPIO 19/20** = native USB D−/D+.
- **GPIO 15/16** = the 32.768 kHz crystal (XTAL_32K_P/N).
- **GPIO 1–10** are both ADC1 and RTC GPIOs: sensor ports and every analog signal go here (ADC2 doesn't work with Wi-Fi on).
- **GPIO 0–21** are RTC GPIOs: everything that wakes the node or that the ULP drives while asleep (status LED) goes here.
- Don't use GPIOs the module reserves for its flash/PSRAM; pick a variant without octal PSRAM.

### 6.2 Map

Sensor ports (JST-PH 4-pin): `1` switched 3V3 · `2` GND · `3` A · `4` B. A and B are on GPIO 1–10 (ADC1 and RTC at once).

| GPIO | Function | Dir | Circuit |
|---|---|---|---|
| 1 | Port 1 A | io | ADC / digital. Moisture probe out, float switch (≥ 1 MΩ pull-up), … |
| 2 | Port 1 B | io | Digital / 1-Wire (4.7 kΩ pull-up to the switched rail) |
| 4 | Port 2 A | io | as Port 1 A |
| 5 | Port 2 B | io | as Port 1 B |
| 6 | Battery sense | in | Cell → divider (e.g. 220 k / 220 k) → GPIO6, 100 nF to GND. Divider top switched by GPIO21. |
| 7 | Carrier ID | in | Carrier: ID resistor to GND; core: 100 kΩ pull-up. No carrier = pot node. |
| 8 / 9 | I²C SDA / SCL | io | Built-in SHT40 (0x44), VEML7700 (0x10), Qwiic port, carrier. 4.7 kΩ pull-ups on the core. |
| 10 | Carrier analog (spare) | in | To the carrier header |
| 11 / 12 / 13 | Status LED R / G / B | out | Through series resistors to the RGB LED (common cathode). Driven by the ULP while asleep (FW-PWR-03). |
| 14 | Button | in | To GND, external 1 MΩ pull-up (deep-sleep wake on low). Also on the carrier header for a panel button in parallel. |
| 17 | VBUS sense | in | USB 5 V → 100 k / 200 k divider → GPIO17 (wake on high) |
| 18 | Sensor rail enable | out | High-side P-MOSFET (as §2.3) powering ports 1–2, the Qwiic port and the carrier's sensor supply. Off = default. |
| 21 | Battery divider enable | out | P-MOSFET at the divider top. Off = default. |
| 38, 39, 40, 41, 42, 47, 48 | Carrier header | io | Direct GPIOs for the carrier. `unit` carrier: `level_low`, `level_critical` (XKC-Y25 outputs, 10 kΩ pull-ups to 3.3 V as §2), EC supply gate, safety-bus sense and trip (reserved); 2 spare. |

### 6.3 Power
- **USB-C 5 V** → charger (battery section fitted) or, on carrier builds (no battery), diode-ORed (Schottky) with the header's VIN into the LDO, so a USB cable plugged into a powered node doesn't back-feed the rack supply.
- **Cell** → protection (in the pouch) → charger output / LDO input. LDO 3.3 V, ≤ 5 µA idle, ≥ 500 mA, 220–470 µF + 100 nF at the module.
- Charger NTC on the cell (01 §1a). The charge-status pin can go to a spare carrier-header GPIO if the firmware should report "charging".
- **Carrier builds:** 5 V comes from the carrier's supply into the header's VIN; the core makes its own 3.3 V. The carrier's 5 V parts (PH-4502C, XKC-Y25) take 5 V from the carrier, not from the core.
