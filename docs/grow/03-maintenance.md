# 03 — Maintenance

Routines and procedures for a running DWC. Once the nodes and server run, most "check" steps become a glance at the dashboard, and the server reminds you about the rest ([04-server §4a](../spec/04-server.md#4a-care-tasks--reminders)).

## Schedule
| When | Task | Time |
|---|---|---|
| **Daily** (first 2–3 weeks) | Look at the plants, check that the air is bubbling, check the water level. Check pH. | 2 min |
| **Every 2 days** (until the rack node's leak probes exist) | Check that **every tray is dry** (WS-DET-09). Wipe it if not, and find the source. | 2 min |
| **Every 1–3 days** | Check EC + pH. Top up to NORMAL. | 5 min |
| **Every 3–7 days** | HOCl maintenance dose (per product) | 2 min |
| **Weekly** | Compare the node readings against the handheld pens (once the nodes exist). Check the roots (lift the lid; they should be white or cream). Prune or train tall plants. Wipe the trays dry. | 15 min |
| **Every 1–2 weeks** | **Full reservoir change** | 20 min |
| **Every 2–4 weeks** | Calibrate the pH probe(s) and pen | 15 min |
| **Monthly** | Leak sensor test (WS-VER-02). Check the air pump intake filter. Check that the light hangers and safety cords are tight. Press the RCD **T** button. | 15 min |
| **Every 3–6 months** | Replace or clean the air stones (they clog). Check the pH probe's slope. | — |
| **Between grows** | Deep clean: containers, lids, pots, airlines, stones (HOCl soak). Rinse the pebbles and HOCl them (they're reusable). | 1 h |

## Mixing a solution
**Always in a separate container, never in the reservoir with roots in it.** Never pour Part A and Part B concentrates together, and never mix concentrated pH-down with HOCl (it releases chlorine gas).

1. Water at **room temperature (18–22 °C)**. Let tap water stand for a few hours, which also lets the chlorine gas off.
2. Measure the tap water EC once and note it. Hard tap water already carries Ca/Mg, so less Cal-Mag is needed.
3. **Cal-Mag** (if used) → stir.
4. **Part A** → stir.
5. **Part B** → stir.
6. **Check EC**. Adjust with more A+B (equal amounts) or with water.
7. **Adjust pH last** (§ pH adjustment).
8. Let it rest 15 min (aerate it if you can), then re-check the pH.

Doses: follow the nutrient label per litre, then fine-tune to the EC target in the plant's species profile (app). Write down **ml per 10 L** for each stage. After a few batches you'll know them by heart.

## pH adjustment
- Target **5.8–6.2** for most crops. Some go slightly lower (e.g. strawberries 5.5–6.2); check the species profile.
- pH-down is strong. Start with **~0.5 ml per 20 L**, stir, wait 10–15 min, measure, repeat.
- A slow upward drift of 0.1–0.3 a day in DWC is normal; it's the plant eating. Correct when the pH leaves the range, not every day to the exact decimal.
- **Fast swings** (> 0.5 a day) mean too little buffer: a reservoir too small for the plant, or root problems.

## Top-up
Plants drink, so the level drops. Top up to **NORMAL**. What to use depends on the EC trend:

| EC since last check | Means | Top up with |
|---|---|---|
| Rising | Drinking water faster than nutrients | Plain pH-adjusted water |
| Falling | Eating nutrients faster | Nutrient solution at full strength |
| Steady | Balanced | ½-strength solution |

Rule of thumb: **once your top-ups add up to about one full reservoir, do a full change.**

## Full reservoir change
1. **Day before:** mix ~20 L of fresh solution in a canister so it reaches room temperature.
2. Put a towel down. The drain container must hold **≥ the reservoir volume**.
3. **Siphon** through the service port into the drain container ([§ Draining](#draining-through-the-service-port)). **Stay next to it the whole time.** A siphon doesn't stop by itself.
4. Look at the roots and the bucket walls. Slime or a smell → see troubleshooting.
5. Wipe the inside. No soap; a splash of HOCl dilution is fine.
6. Refill with the fresh solution through a funnel, to NORMAL.
7. Dose HOCl (separately from pH-down, after the solution is mixed and pH-adjusted).
8. **Log it:** date, volume, EC, pH, doses.
9. Dispose of the old solution down the toilet or on house plants (diluted 1:3).

Roots can be in air for **10–15 min** if they stay moist and in the dark, so there's no need to rush.

## Draining through the service port
No bottom hole is needed. A **siphon** pulls the water up through the lid's 25 mm service port and down into a lower container. A hose to a canister on the floor is allowed only because you stay next to it (the supervised-manual-work exception in [WS-PRV-05](../spec/06-water-safety.md)).

```
   ┌─────────────▼─┐  ← service port, rigid tube clipped to the lid
   │~~~~~~║~~~~~~~~│    bucket on the rack shelf
   │      ║        │
   └──────╨────────┘  intake near the bottom
          ╲── flexible hose ── ⊗ inline valve
                       ╲──────► drain canister on the FLOOR (lower than the bucket, ≥ 20 L)
```
**Kit:** a squeeze-bulb or shaker siphon, or an aquarium gravel cleaner, whose rigid tube must be no wider than ~20 mm OD to fit the port (otherwise use just the hose). Add a small **inline valve** on the hose and a clip for the outlet. Keep it new and used only for this.

1. Canister on the floor, lower than the bucket, on a towel. **Capacity ≥ the reservoir volume.**
2. Pull the bung and push the hose (or rigid tube) to the bottom. Clip it to the lid.
3. Clip the outlet inside the canister.
4. Start it with the bulb or by shaking. ~5 min for 20 L (10 mm hose).
5. **Stay next to it.** It only stops when the water is below the intake, or when you close the valve.
6. Stop: close the valve or lift the tube out of the water.
7. 1–2 cm stays behind. Sponge it out, or ignore it for a routine change.

**Bucket on the bottom shelf (no room below it):** use a 5 V USB submersible pump on a power bank, or a battery transfer pump, through the same port. Same rules: stay next to it, and the canister must hold the full volume.

**Refilling:** a funnel in the same port, with solution mixed beforehand ([§ Mixing](#mixing-a-solution)).

## HOCl (sterile reservoir)
- **Follow the product label.** Products and strengths differ a lot.
- Dose formula when the label gives a stock strength: **ml = target_ppm × reservoir_L ÷ stock_ppm × 1000**. Example: 2 ppm target in 20 L from a 500 ppm stock → 2 × 20 ÷ 500 × 1000 = **80 ml**.
- Typical maintenance targets are low single-digit ppm. HOCl breaks down quickly in a reservoir with organics, so it's re-dosed every few days and after every change.
- **Never mix HOCl concentrate with pH-down.** Dose them at least 15 min apart, at different spots.
- HOCl kills beneficial microbes too. Don't combine it with "beneficial bacteria" products.
- Log every dose: a care entry on the system (e.g. **Clean**) with your HOCl from the Shelf under **What you used**, or the product and ml in the note (a dedicated entry comes with the doser, M9).

## Calibration (pens & probes)
1. Rinse the probe with distilled or RO water and dab it (don't rub).
2. **pH:** buffer 6.86 (or 7.00) first, then 4.01. Rinse between them.
3. **EC:** 1.413 mS/cm standard at ~25 °C.
4. Store pH probes **wet, in KCl storage solution**. Never in distilled water, never dry.
5. Node probes: the calibration wizard in the app (M5b) records the date and the slope, and reminds you after 21 days. Until then, log a **Calibrate probes** care entry.

## Air system
- Air stones clog with biofilm and minerals, so the bubbles get smaller and the boil weaker. Soak them in HOCl or diluted citric acid, or replace them (cheap).
- Check that every check valve still points the right way after servicing.
- The air pump intake filter (often foam on the bottom): rinse or replace it when it's dusty.

## Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| **Brown, slimy, smelly roots** | Root rot (*Pythium*): warm water (> 22–24 °C; the app warns above 24 °C and below 15 °C, Urgent above 26 °C), low oxygen, light leaks | Full change, HOCl, more air, cool the water (frozen PET bottles in the reservoir), find the light leaks. Trim dead roots with clean scissors. |
| Roots tea-coloured but firm, no smell | Staining from nutrients or tannins | Harmless |
| Green film in the water or on the walls | Light reaching the water | Light-proof the container and lid, and cover the net-pot tops with pebbles |
| pH climbs fast | Small reservoir vs. a big plant, or root rot starting | Check the roots. Top up more often. Think about a bigger reservoir. |
| pH crashes | Root rot (decay acidifies), or an overdose of pH-down | Check the roots. Smaller pH-down doses. |
| EC rises steadily | The plant drinks more than it eats (heat, low humidity) | Top up with plain water. Check the room humidity and temperature. |
| Fruit (tomato, pepper) with a black, leathery bottom | Blossom end rot (calcium transport, uneven EC or watering) | Steady EC (no big swings), Cal-Mag, humidity 50–70%, don't let EC spike |
| Leaf tips brown or burnt | EC too high | Lower EC by 10–20% |
| Yellowing old leaves, from the bottom up | Nitrogen hunger or EC too low | Raise EC. Some yellowing of the oldest leaves is normal. |
| Yellow between the veins on young leaves | Iron/micronutrient lockout from pH too high | Bring pH into range |
| Flowers drop without fruit | Not pollinated, too hot or dry, or stress | Hand-pollinate ([04](04-crops.md#pollination-indoors)). Humidity 50–70%, below 30 °C. |
| Leaf tops bleached or yellow-white | Too much light | Raise the light or lower the dim % |
| Plants stretch, big gaps between leaves | Too little light | Lower the light or raise the dim % |
| Wilting with wet roots | Root rot or a dead air pump | Check the pump, check the roots |
| Water in the tray | **A leak, a splash or condensation** | Find the source **before** wiping it dry. Check the lid seal, the airline holes and the container for cracks. |
