# Changelog

## Coming next

- Buttons, dialogs and rows look and work the same on every screen: the main button comes first, and every dialog closes with the × at the top right. Developer mode has a Style guide page that shows all the parts.
- Care guides: write your own advice about a plant, a kind, a room or a piece of kit, with headings, lists, photos and "If this, then that" lines. It shows quietly at the bottom of that thing's page, all guides are under More, and assistants can write them too.
- Each camera has its own options: how often its picture refreshes, whether pictures can be saved, how often its timelapse takes one and how long it keeps them, whether they are in backups, and a link to a timelapse the camera makes itself. All timelapses together stay under a storage limit you set, and you can free up space per camera.
- Watch a camera live on its page: give it an MJPEG video address beside its picture address. It plays until you stop it or leave the page, and nothing is recorded.

## 0.8.0 — 2026-12-24

- Cameras: add a network camera that gives still pictures, see its newest picture with the time it was taken and save one as a photo of a plant, system, vessel or seed batch it looks at. Assistants can save a picture too.
- A camera that announces itself over MQTT shows up in Add camera, ready to add with one tap.
- A camera can keep a timelapse: one picture each hour the light is on, for 90 days, then one a day. Assistants can list the pictures by day.
- Write notes on a seed batch: they sit on the batch's page, and every plant graduated from it links to them from its History. Assistants can add and read them too.
- Nodes and shelf products can have photos, for example how a node is wired or the dosing table on a label. Assistants can add and list them.
- Opening Rhizel pages one after another in the same tab over plain HTTP no longer stalls for up to a minute now and then: a page you left lets go of its live connection.
- A light's dim slider reaches both ends of its line.

## 0.7.0 — 2026-12-23

- See in Costs on a room or system now opens Costs for just that place: what a room spent and grew, or what a system costs to run. Assistants can ask for one room or system too.
- Low water in a system with a level sensor is now an Urgent alert: after 10 minutes it notifies you even in quiet hours and repeats every 30 minutes until you tap Got it. The top-up task still opens, without a message of its own.
- A warning held back in the night is tried again if sending it fails in the morning, and a "Backup failed" notice is no longer lost when Rhizel restarts before it was sent.
- When a water level sensor reports a fault, a Node health alert now tells you low water can be missed, also while you're away.
- After a test notification Rhizel asks whether it showed up and helps if it didn't; on Samsung phones, install it from Chrome, and an app installed from Samsung Internet gets setup steps.
- Change your password in Settings › Password, which signs out your other devices. Forgot it? A one-time code from the computer that runs Rhizel lets you set a new one from the login page.
- Assistants can say why they changed something: the reason shows under the change in Activity and in History, and under Why when you open it.
- Going away? Set "I'm away" and only serious notifications reach you until that day: Urgent alerts, low water, tray checks, and a sensor node that stops reporting. Care reminders, pH or EC off target and smaller warnings wait in the app. Back to a pile of late tasks, Catch up skips the light ones in one go, with Undo.
- Note how a plant looks, from 1 to 5: How it looks in More care or About this plant, and tap a score in History to correct it. Assistants can correct it too.
- Ended a plant by mistake, or it recovered? Undo on the message puts it straight back, and Bring back on the ended plant's page returns it with its history, in its old place or not placed. Assistants can do it too.
- External devices: read sensors and smart plugs from your MQTT broker. Add a device under Settings, pick which place or equipment each value belongs to, and the value shows as a chip on its page, in the light line and on a chart that says where it comes from. A plug that reports watts can count an equipment's energy instead of the estimate.
- A soil moisture sensor on your broker can say when a soil pot needs water: watering is due at the plant's dry level, and the plant's Soil moisture card shows the reading and which device it is from.
- Browse topics, in a device's sheet, listens for a few seconds and lists what your devices publish, so you pick a topic instead of typing it.
- Pot nodes: readings make watering and top-ups due, node templates, a button you set in the app, and a dry level that learns from when you water.
- Equipment can be a Tool (a pH pen, a meter) with its own reminders (calibrate every 14 days, clean, check) and a log of what you did; they show on Today and the equipment page, and a log made offline waits and sends later like other care. Equipment, pots and trays can have photos. Assistants get all of it, including adding photos to pots and trays and seeing which pots, trays and systems a heater warms. Backups and exports carry all of it.
- Systems, trays, seed batches and plants show small icons for the lights, heaters, pumps and fans that reach them, with a heater's set point.
- Rooms, areas, plants, systems, trays, equipment, nodes, products, seed packets, plant kinds and seed batches can have other names: add them under Other names when you edit; Search finds plants, rooms, areas, systems and trays by them, the search on the Plants and Spaces lists does too, and assistants find everything.
- The calibrate reminder and its notifications are now just called Calibrate, for probes and tools alike.
- Trays, pots and jars are listed the way you count them: Tray 4 comes before Tray 10.
- A soil-pot plant's page has a Soil moisture card in place of Readings: the pot's newest reading, its dry level and, while the probe isn't calibrated, a link to calibrate it; the assistant's get_plant has it too. A top-up due after rest days that fell entirely in quiet hours is now sent when they end.
- Today names the plant first for a pot or jar with one plant; a jar's or pot's tray check says to check under it, and its plain Check waits while that is due. A system with up to four spots names the plant in each.
- The Plants search says "Also called …" under a plant it found by another name.
- On Today, the name of the plant, pot, tray or equipment a task is about is a link to its page.
- An app update no longer reloads the page while you are filling in a form or sheet: it waits until you go to another page, so nothing you entered is lost.
- After too many wrong passwords the login screen says how long to wait, counts it down, and lets you try again when it ends.
- A photo over 25 MB is turned down right away with "Photos can be at most 25 MB", wherever you add one (a plant, a tray, equipment, a receipt), instead of after a long upload.
- Changed something by mistake, or an assistant did? Open it in Activity and tap Undo this, or ask your assistant, for up to 7 days: added plants, a move, a stage, an ended plant, a seed batch's count or graduated seedlings. It shows you what will change back and what stays, and asks first; the old entry stays in Activity, marked undone.
- Move a heat mat from tray to tray: from the heater's "Warms now" card, or put one tray on heat and take it off from the tray's page. Your assistant can do the same.
- A seed batch shows when it was on heat until it sprouted, and a batch and its plant kind compare batches with and without heat once there are enough. Your assistant can tell you too.
- When more than half of a batch's seeds are up and its tray is on a heat mat, a "Take off heat" task appears: one tap (or your assistant) takes the tray off the mat and says what it warms now, with Undo. A plant kind can be set to keep warm after sprouting instead.

## 0.6.0 — 2026-12-15

- A light's dim level and on/off times, a fan's speed and a heater's thermostat are now fields, not notes, and the energy cost follows them (from the day you change them); type in watts from a plug meter to use them instead of the estimate. Log light (lux) on an area, tray, system or plant and see if it is in range for the plant kind, and a heater's probe temperature; Settings has a Light row for lux, DLI or both. Assistants can log readings and set all of it.
- Adding a plant kind of your own is now a short form: pick what it's like and the care fills in, and if it can't be saved yet it says why in plain words. From Add plant it opens in place, in the dialog and on the page, and you come back with nothing you typed lost.
- The app says kind instead of species everywhere. On a phone, two-way choices and switches are bigger and easier to tap. Settings lists the Extras' own pages under Extras with their icons, and Activity's Room and Up to filters line up with the list and the details beside it.
- CSV exports are safer to open in a spreadsheet: text that starts with `=`, `+`, `-` or `@` is written as text instead of running as a formula.
- Readings are rounded where you read them: water temperature to 1 decimal, pH and EC to 2, with more decimals when needed so a value just past its target doesn't show as the target itself. What's stored doesn't change.
- Ending a plant now resolves its open health issues, so they stop counting. Issues left open on plants ended earlier are resolved too.
- Developer mode: removing a simulated node no longer leaves its last few readings behind, and a simulated node taken offline until reset no longer keeps the server busy.
- Watering or turning a plant that is alone in its pot, logged from the API or an assistant, now resets the pot's reminder, like the pot tile in the app does.
- Seed batches show their photos. Every photo strip (plants, seed batches, systems, vessels) opens a photo to change its caption or delete it, and See all opens the new Gallery: every photo by month, with one filter. On a phone, opening a photo no longer brings up the keyboard.
- Rooms can have areas (a shelf, a windowsill, the floor) holding systems and trays, and several things move between them at once. A lamp or fan can light its whole room, an area (and follow what moves in and out), or picked things; lights mark what sits beside them, and plant, system and vessel pages show what affects them. Every room has a ⋯ menu to rename it.
- Assistants can read what's in a vessel, make and delete areas, move things between them and set what a device reaches, and log care on a batch or several vessels at once.
- Developer mode: the feedback picture can be zoomed. On a computer use the zoom buttons, the + and − keys or Ctrl+scroll, on a phone two fingers; marks stay where you drew them.
- The Safety page's row buttons are one size and line up down each rack's card: only Silence is filled, Manage and Acknowledge are outlines in their colour, and on a phone a row's buttons sit under its text, two as an equal pair, one at half the width.
- Settings has Extras: Costs, Supplies and wishlist, Sensor nodes and Assistants are switches, off on new installs and on wherever you already had data. Turning one off hides it and keeps its data. Settings sections are renamed (Look and time, Plant kinds, Backups) and About has its own page.
- Navigation is four places (Today, Plants, Spaces, Propagate) plus More. Alerts and Safety rise to the main list only when they need a look or a node moves water. On a phone every tab header has one More button, and More lists Alerts, Safety, Activity, Gallery, Costs and Settings. "Spent this month" moved off Today to Costs, and Plants' + offers Add plant or Add several at once.
- Add plant asks three things: what it is, its name and where it lives. Rhizel makes the pot (or jar) and, on a new install, a first room called Home. Where it came from, since, price, variety, growth stage and notes are under More details, with plainer words (Variety, Split, Just for looks). Pressing Enter picks the first match, and a kind that isn't in the list is added on the way: you come back to the form with it picked.
- A new install opens on a short Welcome: add your first plant, log care once, turn on reminders, with doors for adding many plants, growing in water and bringing back a backup. It goes away once the three steps are done, or with Hide this guide.
- The Plants list puts plants that have a pot or jar to themselves under their room, instead of a heading for every pot.
- An empty Spaces page offers Add room right in the empty box.
- 24 common houseplants are built in, so Add plant finds them: pothos, snake plant, ZZ plant, peace lily, spider plant, rubber plant, moth orchid, Christmas cactus, calathea and more, each with starting points for watering, light and feeding. Kinds you added yourself are left as they are.
- A hidden Welcome guide can come back from Settings › About, while it is not finished. A plant added today reads "first day" instead of "day 0". Spaces counts soil pots as pots. A plant in a soil pot no longer shows pH and EC care targets. The phone More page goes back to the tab you opened it from.
- Today shows the grouping choice only when there are six or more tasks, as a quiet Group by task link instead of a switch.
- A plant's page leads with what it needs now: one sentence and one button (Water today, Watered), then Note, Photo and More care, and Coming up. Everything else is behind More care, the ⋯ menu (Edit details, Move, End) or the About this plant fold.

## 0.5.0 — 2026-12-04

- Node adoption wizard: blink a node's light to locate it, assign it to a rack, assign each sensor to a system, reservoir or rack, and run an optional live sensor-trigger check. Use "Assign sensors" on the node page to change this anytime.
- Live calibration wizard for pH, EC and pot moisture probes with live stability feedback, calibration history, pen-check mismatch hints when a hand reading disagrees with a node, and probe/config-sync alerts.
- Status lights and quiet hours: pick colours per alert state in Settings › Nodes, set global or per-node quiet hours (critical alerts always show), blink or test a node's light, and tune chemistry intervals and TDS factors.
- Assistants can list node calibrations, blink or test a node's status light, assign a node's sensors (with confirmation), and change per-node intervals and status-light settings.
- A Safety page: each rack's safety state and bus, leak alarms that repeat every 5 minutes until acknowledged, a 15-minute buzzer silence, and banners you can't dismiss during an emergency.
- Timed maintenance mode for one tray or all of a rack's trays (up to 4 hours, with a warning before it ends), logged as care. Tray-check reminders pause while a tested leak probe covers the system.
- A guided monthly sensor test that checks one probe at a time, keeps its history in exports and backups, and reminds you when a probe goes over 35 days untested.
- Simulated rack nodes in Developer mode, and assistants can read the safety state and test history.
- The Docker image now runs on `arm64` as well as `amd64`.
- Changing the timezone or a node's settings no longer stalls the app for about half a second per node.
- Tidier wording: sensors show names instead of internal ids, sentences no longer use long dashes, and alert titles say pH.
- On a phone nothing is cut off any more: Today's tasks show the task, then where and when on a second line, and list rows wrap instead of ending in "…". The plant page's harvest chart sits in its card and "More…" spans the row.
- A page that can't load says so in plain words; the Alerts list no longer stays on its placeholder when the server fails, and the Plants list shows a placeholder while it loads.
- Plainer wording: Activity and a node's Recent list say what happened instead of showing internal names, a vessel's pill names its task ("Mist in 3 d"), litres are written L, and a soil pot's care is headed "Pot care".
- Tidier screens: Latin names are upright, background glows and the harvest count-up are gone, names wrap on Spaces and Propagate, and seed batches sit as flat rows under matching group headings.
- Activity shows a custom reminder's own words ("Done: Wipe the lid"); entries from before keep "Reminder". A node's Recent list names the sensor ("Leak detected (leak tray 2)"), and the Safety page says "Leads the safety bus", "All grow trays" and "Containment tray 1".
- Species have a "Grown for harvest" setting (assistants can set it too). Unticked, which it is for the built-in ficus, monstera and terrarium, the plant page doesn't offer Harvest.
- A sixth colour scheme, Heather, a muted dusty mauve with dark and light looks.
- Layout tweaks: on a computer the plant page puts History right under Money so far, Add equipment and the photo viewer fit without scrolling, and a node page no longer repeats "Assign sensors" at the bottom; the colour scheme picker on a phone is three across (3 + 3), Today's tasks are one line each on screens 1280 px wide and up, and an empty tab no longer shows a "0 wishes · 0 ready" line.
- A plant with harvests in fewer than 3 weeks no longer shows per week and best week, and its stage and day share one chip, and the Repotted chip is gone (History lists it).

## 0.4.2 — 2026-12-01

- Node values on charts: tap a reading on a system or a sensor on a node page for 24 h, 7 d, 30 d or a year, with your plants' range, the alert limits, what you logged and your care on it.
- Targets per system: from your plants by default, or your own (and "Use the plants' range" to go back). Water temperature warns outside 15–24 °C and is urgent above 26 °C until you set your own. Air temperature and humidity alert only on limits you set; your plants' range shows on the chart.
- Alerts: water too warm or cold, air or humidity outside your own limits, a node offline, a battery low, a sensor gone quiet. They show on Today ("Needs a look"), on the system and node pages and in a new Alerts list; "Got it" says you've seen one.
- Notification categories per phone and service: Digest, Urgent (ignores quiet hours and repeats until you tap Got it), Warnings, Node health and Sensor tasks, each with a test. Phones and services that had Alerts get Urgent, Warnings and Node health.
- Node values now make the same pH, EC and top-up tasks a hand reading does, with the dose when the product is on your shelf.
- The app updates as values, alerts and tasks happen, without refreshing.
- Assistants can list and acknowledge alerts, read a sensor's chart and set a system's targets.
- Graduating seedlings asks where each one moves: a sprout still in its batch's own tray stays in the batch (keep counting it there). A plant graduated too early can be put back into its batch from the plant's More menu, with its photos; assistants can do it too after you confirm.
- Putting a plant back in its batch keeps its own reminders and finished tasks in Activity with its notes, and they show in the entry's details. Old Activity about the plant opens its batch; Activity about anything else that was removed no longer opens a missing page.
- A system or tray with nothing growing in it stops reminding you to water, top up or check it ("Paused while nothing grows here") until a plant or batch goes in, and then its reminders count from that day instead of showing as late at once. The tray-dry check and your own custom reminders keep going.
- Between releases the version reads like 0.4.1+4ca85c3 (the release it builds on and its commit), in Settings and in the side menu, and the Changelog heads this build's unreleased lines with it.
- Photos open large from a plant's picture or its history entry, with caption editing and two-tap delete; Settings › General adds a visual Photos fit setting (Fill, Fit, or Stretch).
- Desktop sidebar collapses to an icon-only rail (default on narrow desktop windows), switching themes cross-fades cleanly, and the sidebar slides in between the app and Settings.
- Time fields use wheels on phones and typed fields on a computer, the day picker applies on Done, and a rule task done today stays on Today marked "Done today".
- Plant More menu is a clean row list with a Track growth switch, a Settling in Start button, and care grouped by system, pot, or plant; Money so far starts with its breakdown collapsed.
- Feedback polish: flat room panels, skeletons on Today and equipment cards, dimmed reloads on Costs, no jump when toggling archived vessels, side-by-side receipts on wide screens, scrollable cost picker and dedicated Developer › Feedback page, one-tap backup path copy, and "Enabled/Disabled" wording.

## 0.4.1 — 2026-11-29

- Changes saved while offline sync again once you're back online, even if you tapped Try again while still offline.
- Opening a new container defaults to today in your Settings timezone, not the device's, around midnight.
- Settings › Money, Species and Product pages have even card padding again, and a product counted in pieces no longer leaves an empty cell on its page.
- Assistants can attach a photo file from your computer to a plant, seed batch or system: the full photo is uploaded straight from the file (not through the chat), without its location. Changing or deleting photos stays in the app.

## 0.4.0 — 2026-11-27

- Polished the whole interface on phone and desktop: 5 built-in dark & light color schemes in Settings › General, always-available Search in the desktop sidebar, single-column desktop Plants, Seeds and Shelf lists, cleaner aligned two-column detail pages (Plant, Room, System, Vessel, Product and Costs), framed steppers, required field markers, sharper empty states, and a cleaner login screen.
- Redesigned the phone bottom bar with a central + quick-log button (moving Settings to the top bar), renamed Places to Spaces and Wishlist Got to Owned, gave wide Settings a dedicated sidebar, and switched phone Developer feedback to shake-to-capture.

## 0.3.1 — 2026-11-27

- Settings › Money lists only the currencies in use today, the same on every device, with the common ones first (no more gold, palladium or long-gone currencies).

## 0.3.0 — 2026-11-27

- Equipment per room (lamps, pumps, fans and more, with watts and what each serves), a Shelf tab in Places for your products with a rough how-much-is-left, and an optional "What you used" on your logs, with doses worked out for a reservoir change.
- Self-hosting: the compose file runs the published image by default (pin a version with `RHIZEL_TAG`), and a build from source reports its real version instead of "dev".
- Costs: log what you buy (shop, date, lines, receipt photos) and split it across plants or places, put a price on seed packets, bottles, equipment and bought plants, count electricity from watts and hours at your price per kWh, and note what a harvest is worth. A Costs page shows this month, last month or any range, each plant shows what it cost and gave back (with a "Paying rent?" badge), and systems, vessels and rooms get a small money card.

## 0.2.1 — 2026-11-26

- The first time you open Rhizel after an update, it reloads itself once into the new version, so What's new shows right away.

## 0.2.0 — 2026-11-26

- Nodes: add a sensor node from Settings › Nodes (over Bluetooth on Android and computers, or with a setup code), attach it to a system, and see its readings there next to the ones you log, with its battery and when it was last online. A battery node's wake interval is set in the app.
- Developer mode adds simulated nodes and test systems to try it all before the hardware exists, plus a fault script for throwing bad values at them.
- The installed app's top and bottom phone bars match the app's background (and your light or dark choice) instead of showing green strips.
- When a phone doesn't ask about notifications, Rhizel now says where to allow them: an installed Rhizel app has its own switch in the phone's settings.
- Your seed packets live in Propagate › Seeds: what's left, how old they are, how well they came up, and sowing straight from a packet.
- The app works without a connection: what you last opened stays readable, and logs, readings, tasks, notes and photos wait on the phone and sync when it's back, without doubles.
- Turning on notifications for this device is a clear Turn on button, and it says what's wrong instead of saving forever when the browser hides its question.
- Rhizel backs itself up every night, and a new Rhizel can be restored from a backup in Settings › Data.
- Moving a plant you just added to its next stage no longer fails in the first hour or two after midnight.
- On a computer, the Plants and Propagate pages fit groups of different sizes into two columns without big empty gaps.
- A wishlist in Propagate for plants and seeds you'd like to get, with a "from" month for ones that have to wait, and one tap to add it as a seed packet or a plant once you have it.
- Developer mode: a feedback button that captures the screen, lets you circle or arrow the problem and saves it with a note; assistants can read it over MCP.

## 0.1.0 — 2026-11-24

- Rooms, racks and systems, each with its spot map, water-risk level and leak test.
- Plants from seed or shop to harvest: stages, moves, a journal, photos, health issues and harvest weights.
- Propagation: jars and trays, seed batches with sprout counts, and moving seedlings on.
- Care tasks on Today, learned watering intervals, readings that suggest a fix, and a daily digest with quiet hours.
- Notifications by web push or any Apprise service, and a heartbeat that tells you when the app goes quiet.
- Settling in, resting and display plants change their own care.
- Assistant keys and a built-in MCP endpoint, so Claude can check what's due and log care; every change shows in Activity.
- The version and this changelog in Settings, and a short note like this one after each update.
