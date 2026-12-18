import { topic } from "@rhizel/protocol";
import { type CalibrationPointView, CHEM_DEFAULT_S, isFloorSentinel, isT2Probe, WAKE_DEFAULT_S } from "@rhizel/shared";
import { and, eq, ne, sql } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import { type CareLogged, careListeners } from "../care/events.js";
import { clockMs } from "../clock.js";
import type { Db } from "../db/client.js";
import { node } from "../db/schema.js";
import type { IngestLog } from "../ingest/bad.js";
import { connectMqtt } from "../ingest/mqtt.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import {
  BUFFER_MAX,
  initialSafetyState,
  onCare,
  readings,
  type SimReading,
  type SimSafetyState,
  type SimState,
  safetyPayloadOf,
  simMeta,
  step,
} from "./models.js";

type CalSession = {
  cmd: "calibrate_ph" | "calibrate_ec" | "calibrate_moisture";
  entity: string;
  points: CalibrationPointView[];
  tick: number;
  timer: NodeJS.Timeout;
};

type Running = {
  id: string;
  state: SimState;
  client: MqttClient | null;
  timer: NodeJS.Timeout | null;
  cal: CalSession | null;
  lastStep: number;
  /** `ts`: the reading's own timestamp (whole seconds); the next one for that entity must be later. */
  lastSent: Record<string, { at: number; val: number | boolean; ts: number }>;
  lastSafetyJson: string | null;
  lastSaved: number;
  /** This node's queue: everything that reads or changes `state` or publishes runs here, one at a time. */
  busy: Promise<void>;
  /**
   * A bus change its peers on the rack still have to see. It's set inside this node's queue and handed to the peers
   * only after the job has left it (`serial`): a job never waits on another node's queue, which is what locked two
   * peers up when each one's tick waited on the other's.
   */
  peerSync: { memberNewlyTripped: boolean } | null;
  /** The member's 5 s bus-recovery re-check (WS-BUS-05); one at a time. */
  busTimer: NodeJS.Timeout | null;
};

/** The longest delay setTimeout takes (2^31 - 1 ms); a longer one fires at once. */
const MAX_TIMER_MS = 2_147_483_647;

export type SimSafetyTrigger =
  | { action: "wet"; entity: string }
  | { action: "dry"; entity: string }
  | { action: "fault"; entity: string }
  | { action: "safe_hold"; enabled: boolean }
  | { action: "bus_disagree"; enabled: boolean }
  | { action: "button_maint" }
  | { action: "expire_maint" };

/** How long a waking pot node waits for the server's `set_attention` (FW-PWR-01). */
const ATTENTION_WAIT_MS = 2000;

const RAW_PATTERN =
  /^(status|meta|event|safety|config\/reported|cmd\/result|e\/[a-z0-9_]{1,32}\/state|job\/[a-z0-9_]{1,32})$/;

/**
 * Runs the simulated nodes inside the server (design §7). Each connects with its own broker login and publishes the
 * way the firmware does (02 §3): a unit node stays connected (LWT `offline`), publishes pH and EC every 60 s, water
 * temperature on a 0.1 °C change or every 60 s, levels on a change or every 5 min; a pot node wakes every
 * `report_s`, reports, reads its config, says when it wakes next and disconnects cleanly.
 */
export class SimRunner {
  private sims = new Map<string, Running>();
  private readonly onCareLogged = (e: CareLogged) =>
    void this.nudge(e).catch((err) => this.log.warn({ err: String(err) }, "nudging simulated nodes failed"));

  constructor(
    private readonly db: Db,
    private readonly runtime: () => NodesRuntime | null,
    private readonly log: IngestLog,
    private readonly opts: { tickMs?: number } = {},
  ) {
    careListeners.add(this.onCareLogged);
  }

  running(id: string): boolean {
    return this.sims.has(id);
  }

  async startAll(): Promise<void> {
    const rows = await this.db.select({ id: node.id }).from(node).where(eq(node.simulated, true));
    for (const r of rows)
      await this.start(r.id).catch((err) => this.log.warn({ err: String(err), node: r.id }, "sim start failed"));
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.sims.keys()].map((id) => this.stop(id)));
  }

  async close(): Promise<void> {
    careListeners.delete(this.onCareLogged);
    await this.stopAll();
  }

  async start(id: string): Promise<void> {
    if (this.sims.has(id) || !this.runtime()) return;
    const [r] = await this.db.select().from(node).where(eq(node.id, id));
    if (!r?.simulated || !r.sim) return;
    const sim: Running = {
      id,
      state: r.sim as SimState,
      client: null,
      timer: null,
      cal: null,
      lastStep: Date.now(),
      lastSent: {},
      lastSafetyJson: null,
      lastSaved: Date.now(),
      busy: Promise.resolve(),
      peerSync: null,
      busTimer: null,
    };
    if ((sim.state.kind === "rack" || sim.state.kind === "bus_member") && !sim.state.safety) {
      sim.state = { ...sim.state, safety: initialSafetyState(sim.state.kind, new Date()) };
    }
    this.sims.set(id, sim);
    if (sim.state.kind === "pot") await this.serial(sim, () => this.potWake(sim));
    else await this.serial(sim, () => this.unitConnect(sim));
  }

  async stop(id: string): Promise<void> {
    const sim = this.sims.get(id);
    if (!sim) return;
    this.sims.delete(id);
    if (sim.timer) clearTimeout(sim.timer);
    if (sim.busTimer) clearTimeout(sim.busTimer);
    if (sim.cal) {
      clearInterval(sim.cal.timer);
      sim.cal = null;
    }
    await sim.busy.catch(() => {});
    await this.save(sim);
    // A unit node stopping looks like a clean shutdown: it says offline itself.
    if (sim.client?.connected) {
      await sim.client.publishAsync(topic.status(id), "offline", { qos: 1, retain: true }).catch(() => {});
      await sim.client.endAsync().catch(() => {});
    }
  }

  /** Changes a running (or stopped) node's state; a running one publishes at once. */
  async mutate(id: string, fn: (s: SimState) => SimState): Promise<SimState> {
    const sim = this.sims.get(id);
    if (sim) {
      await this.serial(sim, async () => {
        this.advance(sim);
        sim.state = fn(sim.state);
        await this.save(sim);
        await this.kick(sim);
      });
      return sim.state;
    }
    const [r] = await this.db
      .select()
      .from(node)
      .where(and(eq(node.id, id), eq(node.simulated, true)));
    if (!r?.sim) throw new Error("No such simulated node");
    const next = fn(r.sim as SimState);
    await this.db
      .update(node)
      .set({ sim: next })
      .where(and(eq(node.id, id), eq(node.simulated, true)));
    return next;
  }

  /** Publishes anything as the node (the fault script's broken messages). */
  async raw(id: string, suffix: string, payload: string): Promise<void> {
    if (!RAW_PATTERN.test(suffix)) throw new Error("Not a topic this node may write");
    const client = await this.connectAs(id);
    try {
      await client.publishAsync(`rhizel/${id}/${suffix}`, payload, { qos: 1 });
    } finally {
      if (client !== this.sims.get(id)?.client) await client.endAsync();
    }
  }

  /** Before a simulated node is deleted: clears what it left retained, so a restart doesn't bring it back. */
  async clearRetained(id: string): Promise<void> {
    const [r] = await this.db.select().from(node).where(eq(node.id, id));
    const state = r?.sim as SimState | undefined;
    if (!state) return;
    const client = await this.connectAs(id, false);
    try {
      const topics = [topic.meta(id), topic.status(id), topic.configReported(id), topic.safety(id)];
      for (const e of simMeta(id, state).entities) topics.push(topic.state(id, e.id));
      for (const tp of topics) await client.publishAsync(tp, "", { qos: 1, retain: true });
    } finally {
      await client.endAsync();
    }
  }

  async wake(id: string): Promise<void> {
    const sim = this.sims.get(id);
    if (!sim) return;
    await this.serial(sim, () => (sim.state.kind === "pot" ? this.potWake(sim) : this.kick(sim)));
  }

  /** A pot node's button: keeps the press (with its time) and wakes the node at once (FW-PWR-02). */
  async press(id: string): Promise<void> {
    const sim = this.sims.get(id);
    if (!sim) throw new Error("No such running node");
    if (sim.state.kind !== "pot") throw new Error("Only a pot node has a button");
    await this.serial(sim, async () => {
      const buffer = sim.state.buffer ?? { readings: [], presses: [] };
      sim.state = { ...sim.state, buffer: { ...buffer, presses: [...buffer.presses, Math.floor(clockMs() / 1000)] } };
      await this.save(sim);
      await this.potWake(sim);
    });
  }

  /** Flips a simulated binary sensor for 3 s to test WS-VER-01b live trigger detection (M5b). */
  async triggerBinary(id: string, entityId: string): Promise<boolean> {
    const now = Date.now();
    let flipped = false;
    await this.mutate(id, (s) => {
      const cur = readings(s, new Date(now)).find((r) => r.entity === entityId);
      const nextVal = typeof cur?.val === "boolean" ? !cur.val : false;
      flipped = nextVal;
      return {
        ...s,
        overrides: {
          ...s.overrides,
          [entityId]: { value: nextVal, quality: "ok", until: now + 3_000 },
        },
      };
    });
    return flipped;
  }

  /** Triggers a simulated safety scenario on a rack or bus_member node (M5c §3.4). */
  async triggerSafety(id: string, trig: SimSafetyTrigger): Promise<SimState> {
    const sim = this.sims.get(id);
    if (!sim) throw new Error("Simulated node is not running");
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const forever = nowMs + 30 * 86_400_000;

    await this.serial(sim, async () => {
      this.advance(sim);
      const st = sim.state;
      if (!st.safety) return;
      const sf = structuredClone(st.safety);
      const overrides = { ...st.overrides };

      if (trig.action === "wet") {
        // In TEST mode for this specific probe: brief 2 s dip emitting sensor_tested without latching.
        if (sf.state === "TEST" && sf.test_entity === trig.entity && sf.test_until && sf.test_until * 1000 > nowMs) {
          overrides[trig.entity] = { value: true, quality: "test", until: nowMs + 2_000 };
          sim.state = { ...st, overrides, safety: sf };
          if (sim.client?.connected) {
            await this.publishReadings(sim, readings(sim.state, new Date(nowMs)), sim.client);
            await this.emitEvent(sim, "sensor_tested", { result: "ok" }, trig.entity);
          }
          await this.save(sim);
          return;
        }
        overrides[trig.entity] = { value: true, quality: "ok", until: forever };
      } else if (trig.action === "dry") {
        delete overrides[trig.entity];
      } else if (trig.action === "fault") {
        overrides[trig.entity] = { value: false, quality: "fault", until: forever };
      } else if (trig.action === "safe_hold") {
        sf.safe_hold = trig.enabled;
        if (!trig.enabled && sf.state === "SAFE_HOLD") sf.since = nowSec;
      } else if (trig.action === "bus_disagree") {
        sf.bus_disagree = trig.enabled;
      } else if (trig.action === "button_maint") {
        const until = nowSec + 30 * 60;
        const t1Scopes = simMeta(sim.id, st)
          .entities.filter((e) => e.class === "leak" && !isFloorSentinel(e) && !isT2Probe(e))
          .map((e) => e.id);
        for (const sc of t1Scopes) {
          sf.maintenance = [...sf.maintenance.filter((m) => m.scope !== sc), { scope: sc, until, by: "button" }];
          await this.emitEvent(sim, "maintenance_on", { scope: sc, until, by: "button" });
        }
      } else if (trig.action === "expire_maint") {
        sf.maintenance = sf.maintenance.map((m) => ({ ...m, until: nowSec - 1 }));
      }

      sim.state = { ...st, overrides, safety: sf };
      await this.evaluateAndPublishSafety(sim, nowMs, { syncPeers: true });
      if (sim.client?.connected) {
        await this.publishReadings(sim, readings(sim.state, new Date(nowMs)), sim.client);
      }
      await this.save(sim);
    });
    return sim.state;
  }

  // ------------------------------------------------------------------------------------------------ internals

  /** A connect that fails (the broker restarting) is tried again in 30 s instead of stopping the node for good. */
  private async tryConnect(
    sim: Running,
    again: () => Promise<void>,
    url: string,
    o: Parameters<typeof connectMqtt>[1],
  ): Promise<MqttClient | null> {
    try {
      return await connectMqtt(url, o);
    } catch (err) {
      this.log.warn({ err: String(err), node: sim.id }, "simulated node couldn't connect; trying again in 30 s");
      this.schedule(sim, 30_000, again);
      return null;
    }
  }

  private onClientError(id: string) {
    return (err: Error) => this.log.warn({ err: String(err), node: id }, "simulated node's connection");
  }

  /**
   * Runs `fn` on the node's queue. A job never awaits another node's queue from inside its own: two nodes doing that
   * at once wait on each other forever. A bus change the job left for its rack peers goes out once the job is done and
   * this node's queue is free again; the returned promise settles after the peers have seen it.
   */
  private serial(sim: Running, fn: () => Promise<void>): Promise<void> {
    const next = sim.busy.then(fn, fn).catch((err) => this.log.warn({ err: String(err), node: sim.id }, "sim failed"));
    sim.busy = next;
    return next.then(() => this.flushPeerSync(sim));
  }

  private async flushPeerSync(sim: Running): Promise<void> {
    const req = sim.peerSync;
    if (!req) return;
    sim.peerSync = null;
    await this.syncRackPeers(sim, req).catch((err) =>
      this.log.warn({ err: String(err), node: sim.id }, "syncing rack peers failed"),
    );
  }

  private advance(sim: Running) {
    const now = Date.now();
    sim.state = step(sim.state, (now - sim.lastStep) / 1000, new Date(now));
    sim.lastStep = now;
  }

  /** Only ever onto a simulated node's row (a restore may have replaced it with a real one). */
  private async save(sim: Running) {
    sim.lastSaved = Date.now();
    await this.db
      .update(node)
      .set({ sim: sim.state })
      .where(and(eq(node.id, sim.id), eq(node.simulated, true)));
  }

  private async connectAs(id: string, useOwn = true): Promise<MqttClient> {
    const own = this.sims.get(id)?.client;
    if (useOwn && own?.connected) return own;
    const rt = this.runtime();
    if (!rt) throw new Error("The broker isn't set up");
    const [r] = await this.db.select().from(node).where(eq(node.id, id));
    const password = (r?.sim as SimState | undefined)?.password ?? "";
    return connectMqtt(rt.config.url, {
      clientId: `${id}-x${Date.now() % 100000}`,
      username: id,
      password,
      onError: this.onClientError(id),
    });
  }

  private async publishReadings(sim: Running, list: SimReading[], client: MqttClient) {
    const now = Math.floor(Date.now() / 1000);
    for (const r of list) {
      // Samples are keyed by (node, entity, second) and a repeat is dropped: a change in the same second as the last
      // reading (a fault set right after a tick) would vanish, so it goes out one second later instead.
      const ts = Math.max(now, (sim.lastSent[r.entity]?.ts ?? 0) + 1);
      const body = { val: r.val, q: r.q, ts, ...(r.volts !== undefined && { volts: r.volts }) };
      await client.publishAsync(topic.state(sim.id, r.entity), JSON.stringify(body), { qos: 0, retain: true });
      sim.lastSent[r.entity] = { at: Date.now(), val: r.val, ts };
    }
  }

  /** Publishes everything now (after a fault was injected), or wakes a pot node. */
  private async kick(sim: Running) {
    if (sim.state.kind === "pot") return this.potWake(sim);
    if (sim.state.offline_until && sim.state.offline_until > Date.now()) return this.unitDrop(sim);
    if (!sim.client?.connected) return this.unitConnect(sim);
    if (sim.state.safety) await this.evaluateAndPublishSafety(sim, Date.now(), { syncPeers: true });
    await this.publishReadings(sim, readings(sim.state, new Date()), sim.client);
  }

  private async emitEvent(sim: Running, type: string, data: Record<string, unknown>, entityId?: string) {
    if (!sim.client?.connected) return;
    await sim.client
      .publishAsync(
        topic.event(sim.id),
        JSON.stringify({
          type,
          ...(entityId && { entity: entityId }),
          ts: Math.floor(Date.now() / 1000),
          data,
        }),
        { qos: 1 },
      )
      .catch(() => {});
  }

  private async publishSafety(sim: Running, force = false) {
    if (!sim.state.safety || !sim.client?.connected) return;
    const json = JSON.stringify(safetyPayloadOf(sim.state.safety));
    if (!force && json === sim.lastSafetyJson) return;
    sim.lastSafetyJson = json;
    await sim.client.publishAsync(topic.safety(sim.id), json, { qos: 1, retain: true }).catch(() => {});
  }

  /** Evaluates local safety state machine, optionally synchronising shared rack bus peers (M5c §3.4). */
  private async evaluateAndPublishSafety(
    sim: Running,
    nowMs: number,
    opts: { syncPeers?: boolean; forcePublish?: boolean; memberNewlyTripped?: boolean } = {},
  ) {
    if (!sim.state.safety) return;
    const sf = structuredClone(sim.state.safety);
    const nowSec = Math.floor(nowMs / 1000);
    const prevState = sf.state;
    const prevLocalLatched = sf.latched_sources.some((x) => x !== "bus") || sf.safe_hold;

    // 1. Expire silence & test_mode windows.
    if (sf.silenced_until && sf.silenced_until * 1000 <= nowMs) sf.silenced_until = null;
    if (sf.test_until && sf.test_until * 1000 <= nowMs) {
      sf.test_entity = null;
      sf.test_until = null;
    }

    const currentReadings = readings(sim.state, new Date(nowMs));
    const readingMap = new Map(currentReadings.map((r) => [r.entity, r]));
    const leakEntities = simMeta(sim.id, sim.state).entities.filter((e) => e.class === "leak");

    // 2. Expire finished maintenance scopes (WS-MNT-04 wet-on-exit -> TRIPPED).
    const activeMaint: SimSafetyState["maintenance"] = [];
    for (const m of sf.maintenance) {
      if (m.until * 1000 <= nowMs) {
        const wetNow = readingMap.get(m.scope)?.val === true;
        if (wetNow) {
          if (!sf.latched_sources.includes(m.scope)) sf.latched_sources.push(m.scope);
          sf.maint_sources = sf.maint_sources.filter((x) => x !== m.scope);
          delete sf.maint_dry_since[m.scope];
          await this.emitEvent(sim, "maintenance_off", { scope: m.scope, by: "timer", reason: "wet_on_exit" });
        } else {
          sf.maint_sources = sf.maint_sources.filter((x) => x !== m.scope);
          delete sf.maint_dry_since[m.scope];
          await this.emitEvent(sim, "maintenance_off", { scope: m.scope, by: "timer", reason: "expired" });
        }
      } else {
        activeMaint.push(m);
      }
    }
    sf.maintenance = activeMaint;
    const activeMaintSet = new Set(activeMaint.map((m) => m.scope));

    // 3. Evaluate live leak probe readings.
    for (const e of leakEntities) {
      const r = readingMap.get(e.id);
      const isWet = r?.val === true;
      if (isWet) {
        // Tested sensor doesn't latch; every other probe stays armed (02 §6).
        if (sf.test_entity === e.id && sf.test_until && sf.test_until * 1000 > nowMs) continue;
        if (!isFloorSentinel(e) && activeMaintSet.has(e.id)) {
          if (!sf.maint_sources.includes(e.id)) sf.maint_sources.push(e.id);
          delete sf.maint_dry_since[e.id];
        } else if (!sf.latched_sources.includes(e.id)) {
          sf.latched_sources.push(e.id);
          sf.test_entity = null;
          sf.test_until = null;
          await this.emitEvent(sim, "leak_detected", {}, e.id);
        }
      } else if (sf.maint_sources.includes(e.id)) {
        // Non-latching maintenance trip clears 10 s after dry.
        sf.maint_dry_since[e.id] ??= nowMs;
        if (nowMs - sf.maint_dry_since[e.id]! >= 10_000) {
          sf.maint_sources = sf.maint_sources.filter((x) => x !== e.id);
          delete sf.maint_dry_since[e.id];
        }
      }
    }

    // 4. Master receiving a member bus trip.
    if (sf.bus_role === "master" && opts.memberNewlyTripped && !sf.latched_sources.includes("bus")) {
      sf.latched_sources.push("bus");
      sf.test_entity = null;
      sf.test_until = null;
      await this.emitEvent(sim, "bus_tripped", { source: "member" });
    }

    const localTripped = sf.latched_sources.length > 0 || sf.maint_sources.length > 0 || sf.safe_hold;
    const externalLow = await this.computeExternalBusLow(sim);

    // 5. Compute bus & top-level state.
    if (sf.bus_role === "master") {
      sf.bus = localTripped || externalLow ? "tripped" : "ok";
      if (sf.safe_hold) sf.state = "SAFE_HOLD";
      else if (sf.latched_sources.length > 0) sf.state = "TRIPPED";
      else if (sf.maint_sources.length > 0) sf.state = "MAINT";
      else if (sf.test_entity && sf.test_until && sf.test_until * 1000 > nowMs) sf.state = "TEST";
      else if (sf.maintenance.length > 0) sf.state = "MAINT";
      else sf.state = "ARMED";
    } else {
      // bus_member
      const busLow = localTripped || externalLow;
      sf.bus = sf.bus_disagree ? "ok" : busLow ? "tripped" : "ok";
      if (sf.safe_hold) {
        sf.state = "SAFE_HOLD";
        sf.bus_lost_cleared_at = null;
      } else if (sf.latched_sources.length > 0) {
        sf.state = "TRIPPED";
        sf.bus_lost_cleared_at = null;
      } else if (sf.test_entity && sf.test_until && sf.test_until * 1000 > nowMs) {
        sf.state = "TEST";
        sf.bus_lost_cleared_at = null;
      } else if (!sf.bus_disagree && externalLow) {
        sf.state = "BUS_LOST";
        sf.bus_lost_cleared_at = null;
      } else if (sf.state === "BUS_LOST") {
        // WS-BUS-05: 5 s recovery hold before re-arming after bus returns healthy.
        sf.bus_lost_cleared_at ??= nowMs;
        if (nowMs - sf.bus_lost_cleared_at >= 5_000) {
          sf.state = "ARMED";
          sf.bus_lost_cleared_at = null;
        } else {
          const wait = 5_000 - (nowMs - sf.bus_lost_cleared_at) + 50;
          if (sim.busTimer) clearTimeout(sim.busTimer);
          sim.busTimer = setTimeout(() => {
            sim.busTimer = null;
            if (this.sims.get(sim.id) === sim) {
              void this.serial(sim, () => this.evaluateAndPublishSafety(sim, Date.now(), { syncPeers: true }));
            }
          }, wait);
        }
      } else {
        sf.state = "ARMED";
      }
    }

    if (sf.state !== prevState) sf.since = nowSec;
    sim.state = { ...sim.state, safety: sf };
    await this.publishSafety(sim, opts.forcePublish);

    const nowLocalLatched = sf.latched_sources.some((x) => x !== "bus") || sf.safe_hold;
    if (opts.syncPeers) {
      // Handed to the peers once this job has left the queue (see `serial`); a newly tripped member is kept until then.
      const memberNewlyTripped = sf.bus_role === "member" && !prevLocalLatched && nowLocalLatched;
      sim.peerSync = { memberNewlyTripped: memberNewlyTripped || (sim.peerSync?.memberNewlyTripped ?? false) };
    }
  }

  /**
   * Whether this node holds the loop low. A master's own `bus` latch counts: it doesn't re-power the loop until it's
   * acked (WS-BUS-04/07), so its members stay in `BUS_LOST` meanwhile. Members never latch `bus` themselves.
   */
  private isLocalBusActive(s: Running): boolean {
    const sf = s.state.safety;
    if (!sf) return false;
    return sf.latched_sources.length > 0 || sf.maint_sources.length > 0 || sf.safe_hold;
  }

  /** Computes whether any OTHER running simulated safety node on the same rack is pulling the bus low. */
  private async computeExternalBusLow(sim: Running): Promise<boolean> {
    if (!sim.state.safety) return false;
    const [originRow] = await this.db.select({ rackId: node.rackId }).from(node).where(eq(node.id, sim.id));
    if (!originRow?.rackId) return false;
    const rackRows = await this.db
      .select({ id: node.id })
      .from(node)
      .where(and(eq(node.rackId, originRow.rackId), eq(node.simulated, true), ne(node.status, "removed")));
    const peers = rackRows
      .map((r) => this.sims.get(r.id))
      .filter((s): s is Running => Boolean(s?.state.safety && s.id !== sim.id && s.client?.connected));
    if (sim.state.safety.bus_role === "master") {
      return peers.some((p) => p.state.safety!.bus_role === "member" && this.isLocalBusActive(p));
    }
    return peers.some((p) => this.isLocalBusActive(p));
  }

  /**
   * Re-evaluates every OTHER running simulated safety node on the origin's rack, each on its own queue. Called only
   * from outside any node's queue (`flushPeerSync`); each peer works out the loop from the nodes' states when its turn
   * comes, not from a snapshot taken here.
   */
  private async syncRackPeers(origin: Running, opts: { memberNewlyTripped: boolean }) {
    const [originRow] = await this.db.select({ rackId: node.rackId }).from(node).where(eq(node.id, origin.id));
    if (!originRow?.rackId) return;
    const rackRows = await this.db
      .select({ id: node.id })
      .from(node)
      .where(and(eq(node.rackId, originRow.rackId), eq(node.simulated, true), ne(node.status, "removed")));
    const peers = rackRows
      .map((r) => this.sims.get(r.id))
      .filter((s): s is Running => Boolean(s && s !== origin && s.state.safety && s.client?.connected));
    await Promise.all(
      peers.map((p) =>
        this.serial(p, async () => {
          if (this.sims.get(p.id) !== p || !p.state.safety) return;
          await this.evaluateAndPublishSafety(p, Date.now(), {
            memberNewlyTripped: p.state.safety.bus_role === "master" && opts.memberNewlyTripped,
          });
        }),
      ),
    );
  }

  // ---- unit node: always connected

  private async unitConnect(sim: Running) {
    const rt = this.runtime();
    if (!rt || !this.sims.has(sim.id)) return;
    if (sim.state.offline_until && sim.state.offline_until > Date.now()) {
      this.schedule(sim, sim.state.offline_until - Date.now() + 50, () => this.unitConnect(sim));
      return;
    }
    sim.client = await this.tryConnect(sim, () => this.unitConnect(sim), rt.config.url, {
      clientId: sim.id,
      username: sim.id,
      password: sim.state.password,
      will: { topic: topic.status(sim.id), payload: Buffer.from("offline"), qos: 1, retain: true },
      onError: this.onClientError(sim.id),
    });
    if (!sim.client) return;
    await sim.client.publishAsync(topic.meta(sim.id), JSON.stringify(simMeta(sim.id, sim.state)), {
      qos: 1,
      retain: true,
    });
    await sim.client.publishAsync(topic.status(sim.id), "online", { qos: 1, retain: true });
    const c = sim.client;
    c.on("message", (tp, payload) => {
      if (!payload.length || this.sims.get(sim.id) !== sim) return;
      if (tp === topic.cmd(sim.id)) void this.serial(sim, () => this.handleCmd(sim, c, payload));
      else if (tp === topic.configDesired(sim.id)) void this.serial(sim, () => this.handleUnitConfig(sim, c, payload));
    });
    await c.subscribeAsync([topic.cmd(sim.id), topic.configDesired(sim.id)], { qos: 1 });
    this.advance(sim);
    if (sim.state.safety) await this.evaluateAndPublishSafety(sim, Date.now(), { syncPeers: true, forcePublish: true });
    await this.publishReadings(sim, readings(sim.state, new Date()), sim.client);
    this.schedule(sim, this.opts.tickMs ?? 10_000, () => this.unitTick(sim));
  }

  private async handleUnitConfig(sim: Running, client: MqttClient, payload: Buffer) {
    let desired: { rev?: number; intervals?: { chem_s?: number }; tds_factor?: number; rack_peers?: string[] };
    try {
      desired = JSON.parse(payload.toString());
    } catch {
      return;
    }
    if (typeof desired.rev !== "number" || desired.rev === sim.state.rev) return;
    const reasons: string[] = [];
    const chemS = desired.intervals?.chem_s;
    if (chemS !== undefined && (chemS < 30 || chemS > 3600)) reasons.push("intervals.chem_s: out_of_range");
    const tds = desired.tds_factor;
    if (tds !== undefined && (tds < 0.4 || tds > 1.0)) reasons.push("tds_factor: out_of_range");
    if (reasons.length > 0) {
      await client
        .publishAsync(
          topic.event(sim.id),
          JSON.stringify({
            type: "config_rejected",
            ts: Math.floor(Date.now() / 1000),
            data: { rev: desired.rev, reasons },
          }),
          { qos: 1 },
        )
        .catch(() => {});
      return;
    }
    sim.state = {
      ...sim.state,
      rev: desired.rev,
      ...(chemS !== undefined && { chem_s: chemS }),
      ...(tds !== undefined && { tds_factor: tds }),
      ...(sim.state.safety &&
        Array.isArray(desired.rack_peers) && {
          safety: { ...sim.state.safety, rack_peers: desired.rack_peers },
        }),
    };
    await client
      .publishAsync(topic.configReported(sim.id), JSON.stringify(desired), { qos: 1, retain: true })
      .catch(() => {});
  }

  private async handleCmd(sim: Running, client: MqttClient, payload: Buffer) {
    let msg: { req?: string; cmd?: string; args?: Record<string, unknown> };
    try {
      msg = JSON.parse(payload.toString());
    } catch {
      return;
    }
    if (!msg.req || !msg.cmd) return;
    const reply = (ok: boolean, dataOrErr: Record<string, unknown> | string = {}) =>
      client
        .publishAsync(
          topic.cmdResult(sim.id),
          JSON.stringify(
            ok ? { req: msg.req, ok: true, data: dataOrErr } : { req: msg.req, ok: false, error: dataOrErr },
          ),
          { qos: 1 },
        )
        .catch(() => {});

    if (msg.cmd === "identify" || msg.cmd === "test_light") {
      await reply(true, {});
      return;
    }
    if (msg.cmd === "set_attention") {
      const a = msg.args ?? {};
      sim.state = {
        ...sim.state,
        light_state: {
          state: String(a.state ?? "ok"),
          color: String(a.color ?? "#000000"),
          ...(typeof a.since === "number" && { since: a.since }),
        },
      };
      sim.state = { ...sim.state, attention: sim.state.light_state };
      await reply(true, {});
      return;
    }
    if (msg.cmd === "calibrate_ph" || msg.cmd === "calibrate_ec" || msg.cmd === "calibrate_moisture") {
      const entityId = msg.cmd === "calibrate_ph" ? "ph" : msg.cmd === "calibrate_ec" ? "ec" : "soil_moisture";
      const stepName = String(msg.args?.step ?? "");
      if (stepName === "start") {
        if (sim.cal) clearInterval(sim.cal.timer);
        const session: CalSession = {
          cmd: msg.cmd,
          entity: entityId,
          points: [],
          tick: 0,
          timer: setInterval(() => {
            session.tick++;
            const stable = session.tick >= 2;
            const sigma = stable ? 0.35 : Number((2.5 / session.tick).toFixed(2));
            const val = entityId === "ph" ? 4.01 : entityId === "ec" ? 1.413 : 42;
            const raw = entityId === "ph" ? 175.2 : entityId === "ec" ? 842.5 : 2200;
            void client
              .publishAsync(
                topic.event(sim.id),
                JSON.stringify({
                  type: "calibration_sample",
                  entity: entityId,
                  ts: Math.floor(Date.now() / 1000),
                  data: {
                    raw,
                    val,
                    sigma,
                    stable,
                    stable_s: stable ? 10 : Math.min(9, session.tick * 3),
                    temp_c: 22.1,
                  },
                }),
                { qos: 1 },
              )
              .catch(() => {});
          }, 500),
        };
        sim.cal = session;
        await reply(true, { timeout_s: 600 });
        return;
      }
      if (stepName === "cancel") {
        if (sim.cal) {
          clearInterval(sim.cal.timer);
          sim.cal = null;
        }
        await reply(true, {});
        return;
      }
      if (!sim.cal || sim.cal.cmd !== msg.cmd) {
        await reply(false, "not_in_calibration");
        return;
      }
      if (stepName === "capture") {
        if (msg.cmd === "calibrate_ph") {
          const buffer = Number(msg.args?.buffer);
          const rawMv = Number(((7.0 - buffer) * 58.2).toFixed(1));
          sim.cal.points = [
            ...sim.cal.points.filter((p) => p.ref !== buffer),
            { ref: buffer, raw: rawMv, temp_c: 22.1 },
          ];
          await reply(true, {
            buffer,
            raw_mv: rawMv,
            sigma_mv: 0.35,
            temp_c: 22.1,
            points_captured: sim.cal.points.map((p) => p.ref),
          });
        } else if (msg.cmd === "calibrate_ec") {
          const std = Number(msg.args?.standard_ms);
          const raw = Number((std * 600).toFixed(1));
          sim.cal.points = [...sim.cal.points.filter((p) => p.ref !== std), { ref: std, raw, temp_c: 22.1 }];
          await reply(true, {
            standard_ms: std,
            raw,
            sigma: 0.4,
            temp_c: 22.1,
            points_captured: sim.cal.points.map((p) => p.ref),
          });
        } else {
          const pt = String(msg.args?.point) as "dry" | "wet";
          const raw = pt === "dry" ? 2840 : 1190;
          sim.cal.points = [...sim.cal.points.filter((p) => p.ref !== pt), { ref: pt, raw }];
          await reply(true, {
            point: pt,
            raw,
            sigma: 2.1,
            points_captured: sim.cal.points.map((p) => p.ref),
          });
        }
        return;
      }
      if (stepName === "commit") {
        const pts = sim.cal.points;
        if (msg.cmd === "calibrate_ph" && pts.length < 2) {
          await reply(false, "need_two_points");
          return;
        }
        if (msg.cmd === "calibrate_ec" && pts.length < 1) {
          await reply(false, "need_one_point");
          return;
        }
        if (
          msg.cmd === "calibrate_moisture" &&
          (!pts.some((p) => p.ref === "dry") || !pts.some((p) => p.ref === "wet"))
        ) {
          await reply(false, "need_dry_and_wet");
          return;
        }
        clearInterval(sim.cal.timer);
        sim.cal = null;
        const ts = Math.floor(Date.now() / 1000);
        const doneData =
          msg.cmd === "calibrate_ph"
            ? { slope_pct: 97.4, offset_mv: -1.8, points: pts, ts }
            : msg.cmd === "calibrate_ec"
              ? { k_factor: 1.02, points: pts, ts }
              : { dry_raw: 2840, wet_raw: 1190, points: pts, ts };
        // Clear any uncalibrated override on this entity.
        if (sim.state.overrides[entityId]?.quality === "uncalibrated") {
          delete sim.state.overrides[entityId];
        }
        await client
          .publishAsync(
            topic.event(sim.id),
            JSON.stringify({ type: "calibration_done", entity: entityId, ts, data: doneData }),
            { qos: 1 },
          )
          .catch(() => {});
        await reply(true, doneData);
        return;
      }
    }
    if (
      msg.cmd === "safety_ack" ||
      msg.cmd === "safety_silence" ||
      msg.cmd === "maintenance" ||
      msg.cmd === "test_mode"
    ) {
      await this.handleSafetyCmd(sim, msg.cmd, msg.args ?? {}, reply);
      return;
    }
    await reply(false, "unknown_cmd");
  }

  private async handleSafetyCmd(
    sim: Running,
    cmd: "safety_ack" | "safety_silence" | "maintenance" | "test_mode",
    args: Record<string, unknown>,
    reply: (ok: boolean, dataOrErr?: Record<string, unknown> | string) => Promise<unknown>,
  ) {
    if (!sim.state.safety) {
      await reply(false, "unsupported");
      return;
    }
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const sf = structuredClone(sim.state.safety);
    const meta = simMeta(sim.id, sim.state);
    const leakEntities = meta.entities.filter((e) => e.class === "leak");
    const curReadings = new Map(readings(sim.state, new Date(nowMs)).map((r) => [r.entity, r]));

    if (cmd === "safety_ack") {
      // A simulated node has no hard caps (WS-STP-02); a cap ack must never clear a leak latch.
      if (args.scope === "cap") {
        await reply(false, "no_cap_latched");
        return;
      }
      if (sf.latched_sources.length === 0 && !sf.safe_hold) {
        await reply(false, "not_latched");
        return;
      }
      const anyLocalStillActive = leakEntities.some((e) => {
        const r = curReadings.get(e.id);
        return sf.latched_sources.includes(e.id) && (r?.val === true || r?.q === "fault");
      });
      if (anyLocalStillActive) {
        await reply(false, "source_still_active");
        return;
      }
      sf.latched_sources = [];
      sf.safe_hold = false;
      sf.silenced_until = null;
      sim.state = { ...sim.state, safety: sf };
      await this.emitEvent(sim, "safety_ack", { scope: String(args.scope ?? "latch") });
      await this.evaluateAndPublishSafety(sim, nowMs, { syncPeers: true, forcePublish: true });
      await this.save(sim);
      await reply(true, { state: sim.state.safety!.state });
      return;
    }

    if (cmd === "safety_silence") {
      if (!meta.capabilities?.includes("buzzer")) {
        await reply(false, "no_buzzer");
        return;
      }
      if (sf.state !== "TRIPPED") {
        await reply(false, "not_tripped");
        return;
      }
      const mins = Math.min(15, Math.max(1, Number(args.minutes ?? 15)));
      sf.silenced_until = nowSec + mins * 60;
      sim.state = { ...sim.state, safety: sf };
      await this.publishSafety(sim, true);
      await this.save(sim);
      await reply(true, { silenced_until: sf.silenced_until });
      return;
    }

    if (cmd === "maintenance") {
      const scope = String(args.scope ?? "");
      const mins = Math.min(240, Math.max(0, Math.round(Number(args.minutes ?? 0))));
      if (scope === "leak_floor" || leakEntities.some((e) => e.id === scope && isFloorSentinel(e))) {
        await reply(false, "floor_never_muted");
        return;
      }
      const scopes =
        scope === "all_t1"
          ? leakEntities.filter((e) => !isFloorSentinel(e) && !isT2Probe(e)).map((e) => e.id)
          : leakEntities.some((e) => e.id === scope)
            ? [scope]
            : [];
      if (scopes.length === 0) {
        await reply(false, "unknown_scope");
        return;
      }
      if (mins === 0) {
        for (const sc of scopes) {
          sf.maintenance = sf.maintenance.filter((m) => m.scope !== sc);
          sf.maint_sources = sf.maint_sources.filter((x) => x !== sc);
          delete sf.maint_dry_since[sc];
          const wetNow = curReadings.get(sc)?.val === true;
          if (wetNow) {
            if (!sf.latched_sources.includes(sc)) sf.latched_sources.push(sc);
            await this.emitEvent(sim, "maintenance_off", { scope: sc, by: "ui", reason: "wet_on_exit" });
          } else {
            await this.emitEvent(sim, "maintenance_off", { scope: sc, by: "ui", reason: "ended" });
          }
        }
        sim.state = { ...sim.state, safety: sf };
        await this.evaluateAndPublishSafety(sim, nowMs, { syncPeers: true, forcePublish: true });
        await this.save(sim);
        await reply(true, { scope, until: null });
        return;
      }
      const until = nowSec + mins * 60;
      for (const sc of scopes) {
        sf.maintenance = [...sf.maintenance.filter((m) => m.scope !== sc), { scope: sc, until, by: "ui" }];
        await this.emitEvent(sim, "maintenance_on", { scope: sc, until, by: "ui" });
      }
      sim.state = { ...sim.state, safety: sf };
      await this.evaluateAndPublishSafety(sim, nowMs, { syncPeers: true, forcePublish: true });
      await this.save(sim);
      await reply(true, { scope, until });
      return;
    }

    if (cmd === "test_mode") {
      const action = String(args.action ?? "");
      if (action === "stop") {
        sf.test_entity = null;
        sf.test_until = null;
        const cleanedOverrides = Object.fromEntries(
          Object.entries(sim.state.overrides).filter(([, o]) => o.quality !== "test"),
        );
        sim.state = { ...sim.state, overrides: cleanedOverrides, safety: sf };
        await this.evaluateAndPublishSafety(sim, nowMs, { syncPeers: true, forcePublish: true });
        await this.save(sim);
        await reply(true, {});
        return;
      }
      if (action === "start") {
        const entityId = String(args.entity ?? "");
        if (sf.state === "TRIPPED" || sf.state === "SAFE_HOLD") {
          await reply(false, "safety_active");
          return;
        }
        if (!leakEntities.some((e) => e.id === entityId)) {
          await reply(false, "unknown_entity");
          return;
        }
        const timeoutS = Math.min(600, Math.max(30, Number(args.timeout_s ?? 600)));
        sf.test_entity = entityId;
        sf.test_until = nowSec + timeoutS;
        const cleanedOverrides = Object.fromEntries(
          Object.entries(sim.state.overrides).filter(([, o]) => o.quality !== "test"),
        );
        sim.state = { ...sim.state, overrides: cleanedOverrides, safety: sf };
        await this.evaluateAndPublishSafety(sim, nowMs, { syncPeers: true, forcePublish: true });
        await this.save(sim);
        await reply(true, { entity: entityId, until: sf.test_until });
        return;
      }
      await reply(false, "invalid_action");
    }
  }

  /** Off the network without saying goodbye: the broker publishes its LWT. */
  private async unitDrop(sim: Running) {
    if (sim.cal) {
      clearInterval(sim.cal.timer);
      sim.cal = null;
    }
    const c = sim.client;
    sim.client = null;
    if (c) {
      c.stream.destroy();
      c.end(true);
    }
    this.schedule(sim, Math.max(50, (sim.state.offline_until ?? Date.now()) - Date.now() + 50), () =>
      this.unitConnect(sim),
    );
  }

  private async unitTick(sim: Running) {
    if (!this.sims.has(sim.id)) return;
    this.advance(sim);
    if (sim.state.offline_until && sim.state.offline_until > Date.now()) return this.unitDrop(sim);
    if (!sim.client?.connected) return this.unitConnect(sim);
    const now = Date.now();
    const chemMs = (sim.state.chem_s ?? CHEM_DEFAULT_S) * 1000;
    const due = readings(sim.state, new Date(now)).filter((r) => {
      const last = sim.lastSent[r.entity];
      if (!last) return true;
      const age = now - last.at;
      if (r.entity === "water_temp") return age >= 60_000 || Math.abs(Number(r.val) - Number(last.val)) >= 0.1;
      if (typeof r.val === "boolean") return age >= 300_000 || r.val !== last.val;
      if (r.entity === "ph" || r.entity === "ec" || r.entity === "tds") return age >= chemMs;
      return age >= 60_000;
    });
    await this.publishReadings(sim, due, sim.client);
    if (sim.state.safety) await this.evaluateAndPublishSafety(sim, now, { syncPeers: true });
    if (now - sim.lastSaved >= 60_000) await this.save(sim);
    this.schedule(sim, this.opts.tickMs ?? 10_000, () => this.unitTick(sim));
  }

  // ---- pot node: sleeps between wakes

  /**
   * One wake (FW-PWR-01): connect, publish the presses and readings kept from earlier wakes, then the fresh ones,
   * read the config, wait up to 2 s for the server's `set_attention`, say it sleeps and disconnect. Off the network
   * it keeps the wake's readings (and any press) for the next one instead.
   */
  private async potWake(sim: Running) {
    const rt = this.runtime();
    if (!rt || !this.sims.has(sim.id)) return;
    this.advance(sim);
    const interval = () => (sim.state.report_s ?? WAKE_DEFAULT_S) * 1000;
    if (sim.state.offline_until && sim.state.offline_until > Date.now()) {
      // A missed wake: nothing is published, the server sees it late, then offline. The node keeps what it read.
      this.bufferReadings(sim);
      await this.save(sim);
      this.schedule(sim, interval(), () => this.potWake(sim));
      return;
    }
    const client = await this.tryConnect(sim, () => this.potWake(sim), rt.config.url, {
      clientId: sim.id,
      username: sim.id,
      password: sim.state.password,
      onError: this.onClientError(sim.id),
    });
    if (!client) return;
    const answered = this.listenForAttention(sim, client);
    try {
      // Subscribed before anything is published: the server answers a few hundred ms after the wake's last state.
      await client.subscribeAsync(topic.cmd(sim.id), { qos: 1 });
      await client.publishAsync(topic.status(sim.id), "online", { qos: 1, retain: true });
      await client.publishAsync(topic.meta(sim.id), JSON.stringify(simMeta(sim.id, sim.state)), {
        qos: 1,
        retain: true,
      });
      // Presses first (the server handles them before the wake's readings), oldest first, then the kept readings
      // under the time they were taken, then fresh ones.
      const kept = sim.state.buffer;
      for (const ts of kept?.presses ?? [])
        await client.publishAsync(topic.event(sim.id), JSON.stringify({ type: "button_press", ts, data: {} }), {
          qos: 1,
        });
      for (const r of kept?.readings ?? []) {
        const { ts, entity, ...rest } = r;
        await client.publishAsync(topic.state(sim.id, entity), JSON.stringify({ ...rest, ts }), {
          qos: 0,
          retain: true,
        });
      }
      if (kept) {
        const { buffer: _sent, ...rest } = sim.state;
        sim.state = rest;
      }
      await this.publishReadings(sim, readings(sim.state, new Date()), client);
      const desired = await this.readConfig(client, sim.id);
      if (desired && desired.rev !== sim.state.rev) {
        const reportS = desired.intervals?.report_s;
        if (reportS) sim.state = { ...sim.state, report_s: Math.min(86_400, Math.max(60, reportS)) };
        sim.state = { ...sim.state, rev: desired.rev };
        await client.publishAsync(topic.configReported(sim.id), JSON.stringify(desired), { qos: 1, retain: true });
      }
      await answered.wait(ATTENTION_WAIT_MS);
      const now = Math.floor(Date.now() / 1000);
      const status = { state: "asleep", ts: now, next_wake: now + (sim.state.report_s ?? WAKE_DEFAULT_S) };
      await client.publishAsync(topic.status(sim.id), JSON.stringify(status), { qos: 1, retain: true });
      await this.save(sim);
    } finally {
      answered.stop();
      await client.endAsync();
    }
    this.schedule(sim, interval(), () => this.potWake(sim));
  }

  /** What an offline wake read, kept with the time it was taken; the oldest go past 200. */
  private bufferReadings(sim: Running) {
    const ts = Math.floor(Date.now() / 1000);
    const buffer = sim.state.buffer ?? { readings: [], presses: [] };
    const readings_ = [...buffer.readings, ...readings(sim.state, new Date()).map((r) => ({ ...r, ts }))];
    sim.state = { ...sim.state, buffer: { ...buffer, readings: readings_.slice(-BUFFER_MAX) } };
  }

  /**
   * Answers the server's `set_attention` as it comes (the sleeping node's status colour); `wait` resolves once one
   * came or after `ms`, whichever is first.
   */
  private listenForAttention(sim: Running, client: MqttClient) {
    let timer: NodeJS.Timeout | undefined;
    let done!: () => void;
    const got = new Promise<void>((resolve) => (done = resolve));
    const on = (tp: string, payload: Buffer) => {
      if (tp !== topic.cmd(sim.id)) return;
      let isAttention = false;
      try {
        const m = JSON.parse(payload.toString()) as { req?: unknown; cmd?: unknown };
        isAttention = m.cmd === "set_attention" && typeof m.req === "string";
      } catch {}
      void this.handleCmd(sim, client, payload).then(() => {
        if (isAttention) done();
      });
    };
    client.on("message", on);
    return {
      wait: async (ms: number) => {
        await Promise.race([got, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
        clearTimeout(timer);
      },
      stop: () => {
        clearTimeout(timer);
        client.off("message", on);
        done();
      },
    };
  }

  /** Its retained config, if the server has sent one (waits briefly for the broker to deliver it). */
  private async readConfig(client: MqttClient, id: string) {
    return new Promise<{ rev: number; intervals?: { report_s?: number } } | null>((resolve) => {
      const done = (v: { rev: number } | null) => {
        clearTimeout(timer);
        client.off("message", on);
        resolve(v);
      };
      const on = (tp: string, p: Buffer) => {
        if (tp !== topic.configDesired(id) || !p.length) return;
        try {
          done(JSON.parse(p.toString()));
        } catch {
          done(null);
        }
      };
      const timer = setTimeout(() => done(null), 1000);
      client.on("message", on);
      void client.subscribeAsync(topic.configDesired(id), { qos: 1 }).catch(() => done(null));
    });
  }

  private schedule(sim: Running, ms: number, fn: () => Promise<void>) {
    if (sim.timer) clearTimeout(sim.timer);
    // Node fires a timer longer than ~24.8 days after 1 ms. Waits that long ("offline until reset") wake early and
    // check again instead of spinning.
    sim.timer = setTimeout(() => void this.serial(sim, fn), Math.min(ms, MAX_TIMER_MS));
  }

  /** Care logged on a test system: its simulated nodes react (design §7). */
  private async nudge(e: CareLogged) {
    if (e.scope.type !== "system") return;
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT b.node_id FROM binding b JOIN node n ON n.id = b.node_id AND n.simulated
      WHERE b.valid_to IS NULL AND (
        (b.target_type = 'system' AND b.target_id = ${e.scope.id})
        OR (b.target_type = 'reservoir' AND b.target_id IN (SELECT id FROM reservoir WHERE system_id = ${e.scope.id})))
    `)) as unknown as { node_id: string }[];
    for (const r of rows) await this.mutate(r.node_id, (s) => onCare(s, e.kind, e.data, new Date()));
  }
}
