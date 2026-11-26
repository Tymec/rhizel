# Grow Guides

Practical, hands-on guides for the Rhizel setup. These cover the plants and the water; the electronics are in [`../spec`](../spec/) and [`../../hardware`](../../hardware/).

1. [Germination & seedlings](01-germination.md) — rockwool cubes, heat mat, timelines per crop
2. [DWC setup](02-dwc-setup.md) — building a bucket or rectangular box, leak test, transplanting
3. [Maintenance](03-maintenance.md) — schedule, mixing, pH, top-ups, reservoir changes, HOCl, calibration, troubleshooting
4. [Light & crop basics](04-crops.md) — light by stage, tall plants, indoor pollination, mixing crops

> Numbers here (EC, pH, temperatures, doses) are starting points. Your water, nutrients and plants decide the final values, so log what works and update the crop profiles in the UI.

## Getting started

The order to do things in, from nothing to a running phase-1 grow. No electronics are needed for any of it; the nodes and the rack node come later (milestones M1–M3) and are added to a grow that already works.

| # | Step | Where | Notes |
|---|---|---|---|
| 1 | **Plan your build.** Pick the plants, then the containers that fit them (litres per plant, pot pitch), then the rack and trays, then the lights. | [Build template](../build-template.md), [07 §1a](../spec/07-system-model.md#1a-containers--site-layouts), [grow/04 § Light](04-crops.md#light) | Size the rack from the **trays**, not the containers (00 §2). Plants that need very different light heights need separate light groups. |
| 2 | **Check the safety basics.** | [06 Water safety](../spec/06-water-safety.md) | A 30 mA RCD on the rack's power (Q8), a tray under every container that holds more than 3 L of water (`static` level, 06 §2), a battery floor water alarm (WS-DET-08), nothing mains-powered in or next to a tray. |
| 3 | **Buy.** | Your shopping lists (in your notes folder, [build template](../build-template.md)) | Order long-lead items first: seeds that need cold stratification, the main light, the air pump. |
| 4 | **Start seeds.** | [01 Germination](01-germination.md) | Work backwards from when the containers will be ready. Slow crops (hot peppers, strawberries) take 5–8 weeks to be transplant-ready, so start them while the parts are still arriving. |
| 5 | **Build the containers and trays, mark the levels.** | [02 DWC setup](02-dwc-setup.md) | Lid holes, service port, air stones, check valves. Marks: MAX, SEEDLING, NORMAL, LOW, CRITICAL. |
| 6 | **Leak-test every container for 48 h** over dry paper towels. | [02 § Leak test](02-dwc-setup.md#leak-test-before-plants-ws-ver-01) | Required before plants go in (WS-VER-01). Check the air pump's noise at night while you wait. |
| 7 | **Hang the lights** on the frame, each with a safety cord. | [01 §3.1](../spec/01-hardware.md#31-light-frame--light-groups), [grow/04 § Light](04-crops.md#light) | WS-PRV-09. Drivers never directly above an unlidded container. |
| 8 | **Transplant** when white roots show at the bottom of the cubes. | [02 § Transplant](02-dwc-setup.md#transplant) | Start at the SEEDLING level and low EC; lower to NORMAL once the roots reach the water. |
| 9 | **Maintain.** | [03 Maintenance](03-maintenance.md) | Daily look for the first weeks, pH/EC every 1–3 days, tray-dry check every 2 days (WS-DET-09), full change every 1–2 weeks. |
| 10 | **Move it into the app.** | [Quick start](../../README.md), [deploying](../../deploy/README.md) | Enter rooms, containers and plants; care tasks then tell you what's due. |
| 11 | **Add electronics** one node at a time. | [05 Roadmap](../spec/05-roadmap.md) (M1–M3) | Unit nodes for pH/EC/temperature/level, then the rack node with tray leak probes and the safety bus. |
