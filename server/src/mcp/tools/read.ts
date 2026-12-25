import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ACTOR_TYPES, ActivityQuerySchema, isAway, nowIn, type Species, type TaskView, todayIn } from "@rhizel/shared";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { listActivity } from "../../activity/query.js";
import { latestReadings, listMaintenance, scopeInfos } from "../../care/logs.js";
import { careStatus } from "../../care/rules.js";
import { listTasks } from "../../care/tasks.js";
import { clockNow } from "../../clock.js";
import { area, location, placement, plant, rack, site, species, system, vessel } from "../../db/schema.js";
import { lightOf } from "../../env/light.js";
import { latestEnvManyAny } from "../../external/read.js";
import { affectsOf, heatedBy } from "../../gear/reach.js";
import { countGuidesFor } from "../../guides/service.js";
import { systemNodeCards, systemReadings } from "../../nodes/values.js";
import { notWatched } from "../../nodes/watch.js";
import { getSystemView } from "../../places/service.js";
import { listHarvests, listHealthIssues } from "../../plants/logs.js";
import { getPlantView, listPlants } from "../../plants/service.js";
import { listBatches } from "../../propagation/batches.js";
import { getVesselView } from "../../propagation/vessels.js";
import { listAlerts } from "../../rules/alerts.js";
import { listTargets } from "../../rules/targets.js";
import { getSettings, timezoneFor } from "../../settings/service.js";
import { FIND_KINDS, findEntities } from "../find.js";
import type { McpDeps } from "../server.js";
import { run } from "./result.js";

const READ = { readOnlyHint: true, openWorldHint: false } as const;

/** Species id → common name. */
async function speciesCommon(db: McpDeps["db"]): Promise<Map<string, string>> {
  const rows = await db.select({ id: species.id, data: species.data }).from(species);
  return new Map(rows.map((s) => [s.id, (s.data as Species).names.common]));
}

const taskLine = (t: TaskView) => ({
  id: t.id,
  kind: t.kind,
  text: t.text,
  hint: t.hint,
  due: t.due,
  late_days: t.late_days,
  for: { type: t.scope.type, id: t.scope.id, name: t.scope.name },
});
/** Tasks under their room, rooms in the order they first appear (most urgent first). */
function byRoom(tasks: TaskView[]) {
  const rooms = new Map<string, ReturnType<typeof taskLine>[]>();
  for (const t of tasks) {
    const room = t.scope.room || "No room";
    rooms.set(room, [...(rooms.get(room) ?? []), taskLine(t)]);
  }
  return [...rooms].map(([room, list]) => ({ room, tasks: list }));
}

export function registerReadTools(server: McpServer, { db, config }: McpDeps): void {
  server.registerTool(
    "whats_due",
    {
      title: "What's due",
      description:
        "Care tasks that are late, due today, and due in the next days, grouped by room, with the grower's local time and timezone. While the grower is in away mode it says until when and what still reaches them: Urgent alerts, low water, the dry tray check, leak and safety warnings, and sensor nodes that stop reporting or a water level sensor in fault. Use task ids with complete_task / snooze_task.",
      inputSchema: { days: z.number().int().min(0).max(30).default(2).describe("How many days ahead to include") },
      annotations: READ,
    },
    ({ days }) =>
      run(async () => {
        const tz = await timezoneFor(db, config);
        const today = todayIn(tz);
        const tasks = await listTasks(db, config, { days });
        const { away } = await getSettings(db, config);
        return {
          now: nowIn(tz),
          timezone: tz,
          ...(isAway(away, today) && {
            away: {
              until: away!.until,
              note: "Notifications for care reminders, pH or EC off target and other warnings wait until then; everything still shows in the app. Still sent: Urgent alerts, low water, the dry tray check, leak and safety warnings, and sensor nodes that stop reporting or a water level sensor in fault.",
            },
          }),
          overdue: byRoom(tasks.filter((t) => t.due < today)),
          today: byRoom(tasks.filter((t) => t.due === today)),
          upcoming: byRoom(tasks.filter((t) => t.due > today)),
        };
      }),
  );

  server.registerTool(
    "list_not_watched",
    {
      title: "Pots nobody is watching",
      description:
        "Pots with a living plant whose pot node isn't watching now (offline, not calibrated or verified, or its trigger is off) and that have no watering interval to fall back on (hydroculture, water culture): the grower has to check them by hand. Each has the system_id (for get_system), room, node and the reason (offline, uncalibrated, unverified, trigger_off) with since when it was last heard. Empty when every pot is watched or on its schedule.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ pots: await notWatched(db, clockNow()) })),
  );

  server.registerTool(
    "find",
    {
      title: "Find",
      description:
        "Turn a name into ids: plants, systems, rooms, racks, areas, vessels (with a short line of what's in them), species, seed packets, products and equipment (by name), nodes (by name or id), and external devices (kind device: by name; where is its topic). Purchases only when kinds includes purchase (by shop, or the name of a line not linked to anything). Tolerates typos. Several matches with the same name are all returned; ask the grower which one they mean. Things no longer in use (an ended plant, a retired system or equipment, a finished product: status archived) come with a status and rank just below live ones.",
      inputSchema: {
        query: z.string().min(1).max(100),
        kinds: z.array(z.enum(FIND_KINDS)).optional().describe("Only these kinds"),
      },
      annotations: READ,
    },
    ({ query, kinds }) => run(async () => ({ matches: await findEntities(db, query, { kinds }) })),
  );

  server.registerTool(
    "get_plant",
    {
      title: "Get plant",
      description:
        "A plant: species, stage, where it is (its placement names the area of its system or vessel), its care status, recent care, open health issues, harvests, guides (how many care guides reach it: list_guides for_type plant), and affected_by: the equipment reaching it now (via the plant, its system or vessel, its area or the whole room; lights say under or beside), and light: the newest light reading reaching it (lux, where it was read, its range for the stage, a low / in_range / high verdict unless older than 30 days, DLI in mol/day when a lamp with hours reaches it) or null, and plant.heated: the heater warming it (its own pick, its pot or system) with its set point and newest probe reading, or null. In a soil pot read by a moisture probe or an external device, plant.soil_moisture is the pot's newest reading (value in %, at, source node or device; a node's calibrated: false means watering stays on the interval; a device's has device_id and device_name, calibrated null, and stale: true means it went quiet and watering is on the interval) and plant.dry_level the level it waters at.",
      inputSchema: { id: z.uuid() },
      annotations: READ,
    },
    ({ id }) =>
      run(async () => {
        const view = await getPlantView(db, id);
        const heated = (await heatedBy(db, [{ type: "plant", id }])).get(`plant:${id}`) ?? null;
        const [care, recent, issues, harvests, affected, light, guides] = await Promise.all([
          careStatus(db, config, "plant", id),
          listMaintenance(db, { scope_type: "plant", scope_id: id }),
          listHealthIssues(db, id),
          timezoneFor(db, config).then((tz) => listHarvests(db, id, tz)),
          affectsOf(db, { type: "plant", id }),
          lightOf(db, { type: "plant", id }),
          countGuidesFor(db, "plant", id),
        ]);
        // affected_by already lists the equipment, so the icon list isn't repeated.
        const { gear: _gear, ...shown } = view;
        return {
          plant: { ...shown, heated },
          affected_by: affected,
          light: "light" in light ? light.light : null,
          care,
          recent_care: recent.slice(0, 10),
          open_health_issues: issues.filter((i) => !i.resolved_at),
          harvests: harvests.stats,
          guides,
        };
      }),
  );

  server.registerTool(
    "get_system",
    {
      title: "Get system",
      description:
        "A system: type, status (commissioning until its leak test passes), its area, leak test, sites and the plants in them, latest readings (hand-logged or from a node: source), its nodes with their other values, targets (limits and where they come from), open sensor alerts, its due tasks, and affected_by: the equipment reaching it now, and lux: its latest light value (value, time, source hand or device; a device value has stale and device_name) or null.",
      inputSchema: { id: z.uuid() },
      annotations: READ,
    },
    ({ id }) =>
      run(async () => {
        const view = await getSystemView(db, id);
        const [occupants, readings, targets, tasks, affected] = await Promise.all([
          db
            .select({ site_key: site.siteKey, plant_id: plant.id, plant: plant.name })
            .from(placement)
            .innerJoin(site, eq(site.id, placement.siteId))
            .innerJoin(plant, eq(plant.id, placement.plantId))
            .where(and(eq(site.systemId, id), isNull(placement.validTo))),
          latestReadings(db, "system", id).then((manual) => systemReadings(db, id, manual, clockNow())),
          listTargets(db, id),
          listTasks(db, config, { days: 7 }),
          affectsOf(db, { type: "system", id }),
        ]);
        return {
          system: { ...view, gear: undefined, sites: view.sites.filter((s) => s.status === "active") },
          lux: (await latestEnvManyAny(db, "system", [id], "lux")).get(id) ?? null,
          plants: occupants,
          affected_by: affected,
          latest_readings: readings,
          /** Nodes on it (M2): status, battery and their other values (water levels, climate, light, soil). */
          nodes: await systemNodeCards(db, id, clockNow()),
          /** Per metric: limits, where they come from (plants, yours, built_in) and the plants' range. */
          targets,
          /** Open sensor alerts (list_alerts has the closed ones too). */
          alerts: await listAlerts(db, { system_id: id, open: true }),
          due_tasks: tasks.filter((t) => t.scope.type === "system" && t.scope.id === id).map(taskLine),
        };
      }),
  );

  server.registerTool(
    "get_vessel",
    {
      title: "Get vessel",
      description:
        "A propagation vessel (a tray, jar, pot): its room and area, kind, medium and status; its active seed batches (species, cultivar, sown, sown count, latest sprouted and alive, remaining, first sprout) and up to five recently done ones; the plants in it with their stage; heated (the heater warming it, with its set point and newest probe reading, or null); affected_by (equipment reaching it now); lux (its latest light value: value, time, source hand or device, with stale and device_name for a device; or null); its care status and recent care.",
      inputSchema: { id: z.uuid() },
      annotations: READ,
    },
    ({ id }) =>
      run(async () => {
        const view = await getVesselView(db, id);
        const tz = await timezoneFor(db, config);
        const [[room], batches, plants, affected, care, recent] = await Promise.all([
          db.select({ name: location.name }).from(location).where(eq(location.id, view.location_id)),
          listBatches(db, { vessel_id: id }, tz),
          listPlants(db, { vessel_id: id }),
          affectsOf(db, { type: "vessel", id }),
          careStatus(db, config, "vessel", id),
          listMaintenance(db, { scope_type: "vessel", scope_id: id }),
        ]);
        const common = await speciesCommon(db);
        const batch = (b: (typeof batches)[number]) => {
          const last = b.counts.at(-1);
          return {
            id: b.id,
            species: common.get(b.species_id) ?? b.species_id,
            cultivar: b.cultivar,
            sown_at: b.sown_at,
            sown_count: b.sown_count,
            sprouted: last?.sprouted ?? 0,
            alive: last?.alive ?? 0,
            remaining: b.remaining,
            first_sprout_on: b.first_sprout_on,
          };
        };
        return {
          vessel: {
            id: view.id,
            name: view.name,
            room: { id: view.location_id, name: room?.name ?? "" },
            area: view.area_id ? { id: view.area_id, name: view.area_name } : null,
            kind: view.kind,
            medium: view.medium,
            status: view.status,
            heated: view.heated ?? null,
          },
          batches: {
            active: batches.filter((b) => b.status === "active").map(batch),
            recent: batches
              .filter((b) => b.status === "done")
              .sort((a, b) => b.sown_at.localeCompare(a.sown_at))
              .slice(0, 5)
              .map(batch),
          },
          plants: plants.map((p) => ({ id: p.id, name: p.name, species: p.species.common, stage: p.stage.stage })),
          affected_by: affected,
          lux: (await latestEnvManyAny(db, "vessel", [id], "lux")).get(id) ?? null,
          care,
          recent_care: recent.slice(0, 10),
        };
      }),
  );

  server.registerTool(
    "list_places",
    {
      title: "List places",
      description:
        "Every room with its racks, areas (a shelf, a windowsill: the systems and vessels standing there, and its latest light value as lux: value, time, source hand or device, with stale for a device), systems (not retired) and propagation vessels (with their active seed batches), and how many plants each holds; a system or vessel with a heater has heated (its name, set point, probe). A racked system stays under its rack and carries its area_id; things in no area are listed on the room.",
      inputSchema: {},
      annotations: READ,
    },
    () =>
      run(async () => {
        const [rooms, areas, racks, systems, vessels, plants, batches] = await Promise.all([
          db.select().from(location).orderBy(asc(location.sort), asc(location.name)),
          db.select().from(area).orderBy(asc(area.sort), asc(area.name)),
          db.select().from(rack).orderBy(asc(rack.name)),
          db.select().from(system).where(ne(system.status, "retired")).orderBy(asc(system.name)),
          db.select().from(vessel).where(eq(vessel.status, "active")).orderBy(asc(vessel.name)),
          db.select({ id: plant.id, tracking: plant.tracking }).from(plant).where(eq(plant.status, "alive")),
          listBatches(db, { status: "active" }),
        ]);
        const speciesNames = await speciesCommon(db);
        const areaLux = await latestEnvManyAny(
          db,
          "area",
          areas.map((a) => a.id),
          "lux",
        );
        const { homes } = await scopeInfos(
          db,
          plants.map((p) => ({ type: "plant" as const, id: p.id })),
        );
        // Display-only plants (a leaf in a jar, a terrarium) are counted apart from growing ones.
        const shown = new Set(plants.filter((p) => p.tracking === "display").map((p) => p.id));
        const count = new Map<string, number>();
        const displayCount = new Map<string, number>();
        for (const [plantId, h] of homes) {
          const m = shown.has(plantId) ? displayCount : count;
          m.set(h.id, (m.get(h.id) ?? 0) + 1);
        }
        const heated = await heatedBy(db, [
          ...systems.map((s) => ({ type: "system" as const, id: s.id })),
          ...vessels.map((v) => ({ type: "vessel" as const, id: v.id })),
        ]);
        const warm = (type: "system" | "vessel", id: string) =>
          heated.has(`${type}:${id}`) ? { heated: heated.get(`${type}:${id}`) } : {};
        const display = (id: string) => (displayCount.get(id) ? { display_plants: displayCount.get(id) } : {});
        const sys = (s: (typeof systems)[number]) => ({
          id: s.id,
          name: s.name,
          type: s.type,
          status: s.status,
          plants: count.get(s.id) ?? 0,
          ...display(s.id),
          ...warm("system", s.id),
          ...(s.areaId && { area_id: s.areaId }),
        });
        const ves = (v: (typeof vessels)[number]) => ({
          id: v.id,
          name: v.name,
          kind: v.kind,
          medium: v.medium,
          plants: count.get(v.id) ?? 0,
          ...display(v.id),
          ...warm("vessel", v.id),
          batches: batches
            .filter((b) => b.vessel_id === v.id)
            .map((b) => ({
              id: b.id,
              species: speciesNames.get(b.species_id) ?? b.species_id,
              cultivar: b.cultivar,
              sown_at: b.sown_at,
              sown_count: b.sown_count,
              sprouted: b.counts.at(-1)?.sprouted ?? 0,
              remaining: b.remaining,
            })),
        });
        return {
          rooms: rooms.map((r) => ({
            id: r.id,
            name: r.name,
            racks: racks
              .filter((k) => k.locationId === r.id)
              .map((k) => ({ id: k.id, name: k.name, systems: systems.filter((s) => s.rackId === k.id).map(sys) })),
            areas: areas
              .filter((a) => a.locationId === r.id)
              .map((a) => ({
                id: a.id,
                name: a.name,
                kind: a.kind,
                lux: areaLux.get(a.id) ?? null,
                systems: systems.filter((s) => s.areaId === a.id && !s.rackId).map(sys),
                vessels: vessels.filter((v) => v.areaId === a.id).map(ves),
              })),
            systems: systems.filter((s) => s.locationId === r.id && !s.rackId && !s.areaId).map(sys),
            vessels: vessels.filter((v) => v.locationId === r.id && !v.areaId).map(ves),
          })),
        };
      }),
  );

  server.registerTool(
    "recent_activity",
    {
      title: "Recent activity",
      description:
        "The activity log, newest first: who changed what (the grower, an assistant by key name, an automation, the system). Pass `next` back as `before` for older entries. `undo` on an entry says whether the undo tool can take it back (`can`, `together`: how many changes done with it can go back too, or `why` not); without it this kind of change has no undo. `undone` names the entry that undid it, `undoes` the entry it undid.",
      inputSchema: {
        actor_type: z.enum(ACTOR_TYPES).optional(),
        place_id: z.uuid().optional().describe("A room id"),
        target_type: z.string().max(40).optional().describe("plant, system, location, …"),
        target_id: z.string().max(60).optional(),
        until: z.iso.date().optional().describe("Entries on or before this local day"),
        before: z.string().max(200).optional(),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: READ,
    },
    (args) =>
      run(async () => {
        const page = await listActivity(db, config, ActivityQuerySchema.parse(args));
        return {
          entries: page.entries.map((e) => ({
            id: e.id,
            time: e.time,
            who: e.actor.type === "user" ? "grower" : `${e.actor.type}: ${e.actor.label}`,
            action: e.action,
            target: e.target,
            data: e.data,
            ...(e.reason && { reason: e.reason }),
            ...(e.undo && { undo: e.undo }),
            ...(e.undone && { undone: e.undone }),
            ...(e.undoes && { undoes: e.undoes }),
          })),
          next: page.next,
        };
      }),
  );
}
