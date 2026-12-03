import { topic } from "@rhizel/protocol";
import { type CalibrationPointView, CHEM_DEFAULT_S, WAKE_DEFAULT_S } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import { type CareLogged, careListeners } from "../care/events.js";
import type { Db } from "../db/client.js";
import { node } from "../db/schema.js";
import type { IngestLog } from "../ingest/bad.js";
import { connectMqtt } from "../ingest/mqtt.js";
import type { NodesRuntime } from "../nodes/runtime.js";
import { onCare, readings, type SimReading, type SimState, simMeta, step } from "./models.js";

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
  lastSaved: number;
  busy: Promise<void>;
};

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
      lastSaved: Date.now(),
      busy: Promise.resolve(),
    };
    this.sims.set(id, sim);
    if (sim.state.kind === "unit") await this.serial(sim, () => this.unitConnect(sim));
    else await this.serial(sim, () => this.potWake(sim));
  }

  async stop(id: string): Promise<void> {
    const sim = this.sims.get(id);
    if (!sim) return;
    this.sims.delete(id);
    if (sim.timer) clearTimeout(sim.timer);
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
      const topics = [topic.meta(id), topic.status(id), topic.configReported(id)];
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

  private serial(sim: Running, fn: () => Promise<void>): Promise<void> {
    const next = sim.busy.then(fn, fn).catch((err) => this.log.warn({ err: String(err), node: sim.id }, "sim failed"));
    sim.busy = next;
    return next;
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
    await this.publishReadings(sim, readings(sim.state, new Date()), sim.client);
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
      if (!payload.length) return;
      if (tp === topic.cmd(sim.id)) void this.handleCmd(sim, c, payload);
      else if (tp === topic.configDesired(sim.id)) void this.handleUnitConfig(sim, c, payload);
    });
    await c.subscribeAsync([topic.cmd(sim.id), topic.configDesired(sim.id)], { qos: 1 });
    this.advance(sim);
    await this.publishReadings(sim, readings(sim.state, new Date()), sim.client);
    this.schedule(sim, this.opts.tickMs ?? 10_000, () => this.unitTick(sim));
  }

  private async handleUnitConfig(sim: Running, client: MqttClient, payload: Buffer) {
    let desired: { rev?: number; intervals?: { chem_s?: number }; tds_factor?: number };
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
    await reply(false, "unknown_cmd");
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
    if (now - sim.lastSaved >= 60_000) await this.save(sim);
    this.schedule(sim, this.opts.tickMs ?? 10_000, () => this.unitTick(sim));
  }

  // ---- pot node: sleeps between wakes

  private async potWake(sim: Running) {
    const rt = this.runtime();
    if (!rt || !this.sims.has(sim.id)) return;
    this.advance(sim);
    const interval = () => (sim.state.report_s ?? WAKE_DEFAULT_S) * 1000;
    if (sim.state.offline_until && sim.state.offline_until > Date.now()) {
      // A missed wake: nothing is published; the server sees it late, then offline.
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
    try {
      await client.publishAsync(topic.status(sim.id), "online", { qos: 1, retain: true });
      await client.publishAsync(topic.meta(sim.id), JSON.stringify(simMeta(sim.id, sim.state)), {
        qos: 1,
        retain: true,
      });
      await this.publishReadings(sim, readings(sim.state, new Date()), client);
      const desired = await this.readConfig(client, sim.id);
      if (desired && desired.rev !== sim.state.rev) {
        const reportS = desired.intervals?.report_s;
        if (reportS) sim.state = { ...sim.state, report_s: Math.min(86_400, Math.max(60, reportS)) };
        sim.state = { ...sim.state, rev: desired.rev };
        await client.publishAsync(topic.configReported(sim.id), JSON.stringify(desired), { qos: 1, retain: true });
      }
      const now = Math.floor(Date.now() / 1000);
      const status = { state: "asleep", ts: now, next_wake: now + (sim.state.report_s ?? WAKE_DEFAULT_S) };
      await client.publishAsync(topic.status(sim.id), JSON.stringify(status), { qos: 1, retain: true });
      await this.save(sim);
    } finally {
      await client.endAsync();
    }
    this.schedule(sim, interval(), () => this.potWake(sim));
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
    sim.timer = setTimeout(() => void this.serial(sim, fn), ms);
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
