# 04 — Light & Crop Basics

General rules that apply to any crop. Per-crop targets (pH, EC, water temperature per stage) live in the app as **species profiles** ([04-server §4](../spec/04-server.md)); add or tune them there and log what works. Keep notes about your own crops outside the repo.

## Light
Light groups are described in [01 §3.1](../spec/01-hardware.md): tall plants share a strong light that can rise with them, and short crops get a small light close above them. One fixture can't be at the right height over both a 20 cm and a 2 m canopy.

- **Photoperiod:** **16 h on / 8 h off** is a safe default for day-neutral crops (most peppers, tomatoes, everbearing strawberries) and for leafy greens. Short-day or long-day crops need their own schedule, so give them their own light group.
- Starting points for a ~200 W main light:

| Stage | Dim (starting point) | Height above the canopy |
|---|---|---|
| Seedlings / just transplanted | 25–35% | 60–80 cm |
| Vegetative | 40–60% | 45–60 cm |
| Flowering / fruiting | 60–80% | 40–50 cm |

- For a small light over a short crop, hang it ~20–30 cm above the canopy and go by the plants.
- Raise the light (don't just dim it) if the tallest plant gets close. The tallest plant sets the limit.
- **The same percentage gives a different amount of light on a different fixture.** Use the table as a first guess, then go by the plants: **stretching** (long, thin stems, big gaps between leaves) → more light or lower the fixture. **Bleached or crispy tops** → less light or raise it.

## Tall plants
- **Indeterminate** plants (e.g. vining tomatoes) never stop growing. Plan for 1.5–2 m+. Indoors, train them to a single stem on trellis string + clips, and at the height limit **top** them or "lower and lean" them (unclip, lower the stem and coil it along the bottom).
- **Height budget** under a light frame: container ~36 cm + plant 1.5–2 m + 40–60 cm to the light ≈ 2.5–3 m, more than a garment-rack frame gives (~1.6–1.9 m). So put tall plants' containers on the lowest level, and top or lower-and-lean them once they reach the frame.
- Remove the leaves below the first fruit cluster once fruit sets, for airflow.

## Pollination indoors
Most fruiting crops are self-fertile but need help with no wind or insects:
- **Peppers:** tap each open flower, or swirl a small soft brush inside it, every day or two around midday.
- **Tomatoes:** vibrate each flowering truss for a second or two (an electric toothbrush on the truss stem) every 1–2 days.
- **Strawberries:** brush across all open flowers every few days. Misshapen berries = poor pollination.

Flowers dropping without fruit: usually too hot (> 30–32 °C), too dry, or not pollinated.

## Crowns and stems
- Crown-forming plants (strawberries) need the **crown above the pebbles, never in water**. Crown rot is the main killer.
- Pick off the first flowers for 2–4 weeks after transplant on fruiting crops, so energy goes into roots and leaves first.

## Mixing crops in one reservoir
Only crops with **overlapping** pH, EC and temperature ranges belong in one reservoir. The server warns when they don't ([07 §1a](../spec/07-system-model.md)). Even when the ranges overlap, consider separate containers for large plants: their EC peaks and timing differ, and one root-rot event shouldn't take out both.
