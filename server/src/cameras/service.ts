import { createHash, randomBytes } from "node:crypto";
import {
  CAMERA_ERROR_MESSAGES,
  CAMERA_MESSAGES,
  CAMERA_OPTION_DEFAULTS,
  CAMERA_STATE_AFTER,
  type CameraConnection,
  type CameraCreate,
  type CameraDetail,
  type CameraErrorReason,
  type CameraInfo,
  type CameraLive,
  type CameraLiveTest,
  type CameraLogin,
  type CameraLoginEdit,
  type CameraLoginKind,
  type CameraPatch,
  type CameraSave,
  type CameraState,
  type CameraTest,
  EQUIPMENT_MESSAGES,
  type EquipmentView,
  type CameraOptions as Options,
  type Photo,
} from "@rhizel/shared";
import { eq, inArray } from "drizzle-orm";
import { changes, record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import type { Db, Executor, Tx } from "../db/client.js";
import { camera, equipment } from "../db/schema.js";
import { ConflictError, HttpError, invalid, NotFoundError } from "../errors.js";
import { createEquipment, getEquipment } from "../gear/equipment.js";
import { type ProcessedImage, processImage } from "../photos/process.js";
import { storePhoto } from "../photos/service.js";
import type { CameraNet } from "./address.js";
import { CameraError } from "./error.js";
import { type Fetched, type FetchLimits, fetchBytes, playVideo, type VideoLimits } from "./fetch.js";
import { toPicture } from "./picture.js";
import { seenBy } from "./sees.js";
import { LiveVideo, type Viewer } from "./video.js";

type EquipmentRow = typeof equipment.$inferSelect;
type CameraRow = typeof camera.$inferSelect;
/** What a camera gave: `lastModified` and `ageMs` when it says when the picture was taken. */
type Picture = Omit<Fetched, "bytes"> & { jpeg: Buffer };
type Frame = { id: string; at: Date; jpeg: Buffer; heldSince: number; lastModified: string | null };
type Failure = { reason: CameraErrorReason };

/** Timers and caches run on real time (clock.ts); a picture's own time is the app's. Tests change these. */
export type CameraTiming = {
  /** A picture this young is shown to everyone who asks: a little less than the camera's own interval by default. */
  freshMs: number | null;
  /** After a failure, how long until it is asked again by itself. */
  retryMs: number;
  /** How long an older picture can still be saved. */
  holdMs: number;
  /** With a picture to show, how long a viewer waits for a slow camera. */
  patienceMs: number;
};
const TIMING: CameraTiming = { freshMs: null, retryMs: 60_000, holdMs: 10 * 60_000, patienceMs: 2_500 };
/** All cameras' older pictures together. Each camera's newest is always held. */
const MAX_HELD_BYTES = 32 * 1024 * 1024;
const MAX_FETCHES = 4;
/** A picture taken this recently is shown as the camera's view now. */
const CURRENT_MS = 60_000;
/** Who asks for a picture now (Try now, the assistant's) gets none older than this, however slow the interval. */
const SOON_MS = 4_000;

/** What is known of one connection, in memory only: gone after a restart, except a refused login (in its row). */
type Live = {
  /** Which connection this is about; another address or login starts over. */
  key: string;
  failure: Failure | null;
  triedAt: number | null;
  /** Oldest first. */
  frames: Frame[];
  /** It gave two different pictures the same time, so the time it gives means nothing. */
  wrongTimes: boolean;
  inFlight: Promise<void> | null;
};

export type CameraOptions = {
  net: CameraNet;
  limits?: FetchLimits;
  video?: VideoLimits;
  timing?: Partial<CameraTiming>;
};

/** The login a row holds; null when it lost its secret (a restore). */
function loginOf(row: CameraRow): CameraLogin | null {
  if (row.loginKind === "none") return { kind: "none" };
  if (!row.secret) return null;
  if (row.loginKind === "token") return { kind: "token", token: row.secret };
  return row.username ? { kind: "password", username: row.username, password: row.secret } : null;
}

const OPTIONS = Object.keys(CAMERA_OPTION_DEFAULTS) as (keyof Options)[];
const loginColumns = (login: CameraLogin) => ({
  loginKind: login.kind,
  username: login.kind === "password" ? login.username : null,
  secret: login.kind === "password" ? login.password : login.kind === "token" ? login.token : null,
});

const keyOf = (row: Pick<CameraRow, "url" | "loginKind" | "username" | "secret">) =>
  createHash("sha256")
    .update(JSON.stringify([row.url, row.loginKind, row.username, row.secret]))
    .digest("hex");

/**
 * Whether a live video address gets the camera's login: only on the host of the picture address (small boards stream
 * on another port), and not when that one is https and this one plain http, where anyone could read it.
 */
function getsLogin(liveUrl: string, pictureUrl: string): boolean {
  const live = new URL(liveUrl);
  const picture = new URL(pictureUrl);
  return live.hostname === picture.hostname && (picture.protocol === "http:" || live.protocol === "https:");
}

/** A live video address and the login it gets. `withheld`: there is one, but not for this address. */
type LiveSource = { url: string; login: CameraLogin; withheld: boolean };
function liveSource(url: string, pictureUrl: string, login: CameraLogin): LiveSource {
  const withheld = login.kind !== "none" && !getsLogin(url, pictureUrl);
  return { url, login: withheld ? { kind: "none" } : login, withheld };
}

/** The live video a row holds: null without an address, `login_missing` when it lost the login it needs. */
function liveOf(row: CameraRow): LiveSource | "login_missing" | null {
  if (!row.liveUrl) return null;
  const login = loginOf(row);
  if (login) return liveSource(row.liveUrl, row.url, login);
  if (getsLogin(row.liveUrl, row.url)) return "login_missing";
  return { url: row.liveUrl, login: { kind: "none" }, withheld: true };
}

const liveKeyOf = (id: string, { url, login }: LiveSource) =>
  createHash("sha256")
    .update(JSON.stringify([id, url, login]))
    .digest("hex");
const savedLiveKey = (row: CameraRow | null) => {
  const source = row && liveOf(row);
  return source && source !== "login_missing" ? liveKeyOf(row.equipmentId, source) : null;
};

const optionsOf = (row: CameraRow): Options => ({
  show_every_s: row.showEveryS,
  save_pictures: row.savePictures,
  timelapse: row.timelapse,
  timelapse_every_min: row.timelapseEveryMin,
  keep_days: row.keepDays,
  then_daily: row.thenDaily,
  in_backups: row.inBackups,
  timelapse_link: row.timelapseLink,
});
const optionColumns = (o: Options) => ({
  showEveryS: o.show_every_s,
  savePictures: o.save_pictures,
  timelapse: o.timelapse,
  timelapseEveryMin: o.timelapse_every_min,
  keepDays: o.keep_days,
  thenDaily: o.then_daily,
  inBackups: o.in_backups,
  timelapseLink: o.timelapse_link,
});
/** The options with what `given` says, a field left out as it was. */
const withOptions = (o: Options, given: CameraPatch): Options => ({
  ...o,
  ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)),
});

/** The timelapse switch in Activity; its single pictures aren't recorded. */
const recordTimelapse = (
  tx: Executor,
  device: Pick<EquipmentRow, "id" | "name" | "locationId">,
  on: boolean,
): Promise<unknown> =>
  record(tx, {
    action: "equipment.timelapse",
    target: { type: "equipment", id: device.id, label: device.name },
    placeId: device.locationId,
    data: { on },
  });

const pictureGone = () => new HttpError(410, "picture_gone", CAMERA_MESSAGES.pictureGone);

/**
 * Cameras: asks one for a picture only while someone looks, shares that picture between everyone who does, and keeps
 * the last good one. Nothing here is read by alerts, rules or safety code.
 */
export class Cameras {
  private readonly live = new Map<string, Live>();
  private readonly timing: CameraTiming;
  private running = 0;
  private readonly queue: (() => void)[] = [];
  private readonly video = new LiveVideo();
  /** Cameras whose live video refused its login, with the liveKeyOf it was: not sent again until it is tested. */
  private readonly liveRefused = new Map<string, string>();

  constructor(
    private readonly db: Db,
    private readonly photoDir: string,
    private readonly opts: CameraOptions,
  ) {
    this.timing = { ...TIMING, ...opts.timing };
  }

  /** Whether a camera may be asked at this IP address. */
  allows(ip: string): boolean {
    return this.opts.net.allowed(ip);
  }

  // ------------------------------------------------------------------------------------------ asking a camera

  /** One picture, whoever asks: at most MAX_FETCHES at a time. */
  private async picture(url: string, login: CameraLogin): Promise<Picture> {
    if (this.running >= MAX_FETCHES) await new Promise<void>((go) => this.queue.push(go));
    else this.running++;
    try {
      const { bytes, ...time } = await fetchBytes(new URL(url), login, this.opts.net, this.opts.limits);
      return { jpeg: await toPicture(bytes), ...time };
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }

  private entry(row: CameraRow): Live {
    const key = keyOf(row);
    const known = this.live.get(row.equipmentId);
    if (known?.key === key) return known;
    const fresh: Live = {
      key,
      failure: row.refusedAt ? { reason: "login_refused" } : null,
      triedAt: null,
      frames: [],
      wrongTimes: false,
      inFlight: null,
    };
    this.live.set(row.equipmentId, fresh);
    return fresh;
  }

  private stateOf(row: CameraRow, live: Live): { state: CameraState; error: CameraErrorReason | null } {
    if (!loginOf(row)) return { state: "login_missing", error: "login_missing" };
    if (live.failure) return { state: CAMERA_STATE_AFTER[live.failure.reason], error: live.failure.reason };
    return { state: live.frames.length ? "ok" : "waiting", error: null };
  }

  /** Dated when the camera says it was taken, which can be long before it was asked for; else now. */
  private addFrame(live: Live, { jpeg, ageMs, lastModified }: Picture) {
    live.failure = null;
    const newest = live.frames.at(-1);
    if (lastModified && newest?.lastModified === lastModified && !live.wrongTimes) {
      if (newest.jpeg.equals(jpeg)) {
        newest.heldSince = Date.now();
        return;
      }
      live.wrongTimes = true;
    }
    const at = new Date(clockNow().getTime() - (live.wrongTimes ? 0 : (ageMs ?? 0)));
    live.frames.push({ id: randomBytes(12).toString("hex"), at, jpeg, heldSince: Date.now(), lastModified });
    this.trim();
  }

  /** Lets go of older pictures: past their time, then the oldest of all until the rest fit. */
  private trim() {
    const cutoff = Date.now() - this.timing.holdMs;
    const older: { live: Live; frame: Frame }[] = [];
    let bytes = 0;
    for (const live of this.live.values()) {
      live.frames = live.frames.filter((f, i, all) => i === all.length - 1 || f.heldSince >= cutoff);
      for (const frame of live.frames.slice(0, -1)) {
        older.push({ live, frame });
        bytes += frame.jpeg.length;
      }
    }
    older.sort((a, b) => a.frame.heldSince - b.frame.heldSince);
    for (const { live, frame } of older) {
      if (bytes <= MAX_HELD_BYTES) break;
      live.frames = live.frames.filter((f) => f !== frame);
      bytes -= frame.jpeg.length;
    }
  }

  /**
   * Remembers a refusal in the row (a restart must not ask again), or that it is over. Only for this connection,
   * compared here and not in the query: a failed query's error carries its values, the secret must not be one.
   */
  private async markRefused(row: CameraRow, refused: boolean) {
    await this.db.transaction(async (tx) => {
      const [now] = await tx.select().from(camera).where(eq(camera.equipmentId, row.equipmentId)).for("update");
      if (!now || keyOf(now) !== keyOf(row)) return;
      await tx
        .update(camera)
        .set({ refusedAt: refused ? clockNow() : null })
        .where(eq(camera.equipmentId, row.equipmentId));
    });
  }

  private async fail(row: CameraRow, live: Live, err: unknown) {
    if (!(err instanceof CameraError)) throw err;
    live.failure = { reason: err.reason };
    if (CAMERA_STATE_AFTER[err.reason] === "login_refused") await this.markRefused(row, true);
  }

  /**
   * Asks the camera again when it is time: not while the newest picture is fresh, once a minute after a failure (at
   * once with `now`), never after a refused login. Everyone who asks meanwhile waits for the same answer. A picture
   * older than `notBefore` is never fresh, nor one older than SOON_MS with `soon`.
   */
  private async refresh(
    row: CameraRow,
    live: Live,
    { now = false, soon = now, notBefore }: { now?: boolean; soon?: boolean; notBefore?: Date } = {},
  ): Promise<void> {
    if (live.inFlight) return live.inFlight;
    const login = loginOf(row);
    const { state } = this.stateOf(row, live);
    if (!login || state === "login_refused") return;
    const since = live.triedAt === null ? Number.POSITIVE_INFINITY : Date.now() - live.triedAt;
    const newest = live.frames.at(-1);
    const stale = !!notBefore && !!newest && newest.at < notBefore;
    if (live.failure ? !now && since < this.timing.retryMs : !stale && since < this.freshMs(row, soon)) return;
    live.inFlight = (async () => {
      try {
        this.addFrame(live, await this.picture(row.url, login));
      } catch (err) {
        await this.fail(row, live, err);
      } finally {
        live.triedAt = Date.now();
        live.inFlight = null;
      }
    })();
    return live.inFlight;
  }

  /** A viewer asks every `show_every_s`: a second less, so each asking brings a new picture. */
  private freshMs(row: CameraRow, soon: boolean): number {
    const fresh = this.timing.freshMs ?? Math.max(1_000, row.showEveryS * 1_000 - 1_000);
    return soon ? Math.min(fresh, SOON_MS) : fresh;
  }

  /** Drops what is held of a camera that is no longer in use. */
  forget(id: string) {
    this.live.delete(id);
    this.liveRefused.delete(id);
    this.video.end(id);
  }

  // ------------------------------------------------------------------------------------------ live video

  /** Plays a live video address. Outside the pictures' queue: one that is watched never holds a picture up. */
  private async play(source: LiveSource, signal: AbortSignal, onFrame: (jpeg: Buffer) => void): Promise<never> {
    try {
      return await playVideo(new URL(source.url), source.login, this.opts.net, signal, onFrame, this.opts.video);
    } catch (err) {
      if (source.withheld && err instanceof CameraError && err.reason === "login_needed")
        throw new CameraError("live_login_host");
      throw err;
    }
  }

  /** The first picture of a live video, once it proves to be one. */
  private async firstOf(source: LiveSource): Promise<Buffer> {
    const stop = new AbortController();
    const frames: Buffer[] = [];
    try {
      await this.play(source, stop.signal, (jpeg) => {
        frames.push(jpeg);
        stop.abort();
      });
    } catch (err) {
      if (!frames.length) throw err;
    }
    return toPicture(frames[0]!);
  }

  /**
   * Adds a screen that watches live; resolves once there is a picture for it. The first one starts the camera's
   * video, everyone after shares it, and it stops when the last leaves (`stopWatching`).
   */
  async watch(id: string, viewer: Viewer): Promise<void> {
    const { row } = await this.inUse(this.db, id);
    const source = liveOf(row);
    if (!source) throw new NotFoundError(CAMERA_MESSAGES.noLiveUrl);
    if (source === "login_missing") throw new CameraError("login_missing");
    const key = liveKeyOf(id, source);
    if (source.login.kind !== "none" && (row.refusedAt || this.liveRefused.get(id) === key))
      throw new CameraError("login_refused");
    if (viewer.ended) return;
    try {
      await this.video.watch(id, key, (signal, onFrame) => this.play(source, signal, onFrame), viewer);
      // Changed, retired or deleted between reading it and starting: then nothing else would end this video.
      if (savedLiveKey((await this.inUse(this.db, id)).row) !== key) throw new CameraError("no_frames");
    } catch (err) {
      this.video.leave(viewer);
      if (err instanceof CameraError && err.reason === "login_refused") this.liveRefused.set(id, key);
      throw err;
    }
  }

  stopWatching(viewer: Viewer) {
    this.video.leave(viewer);
  }

  /** Before a shutdown, which would wait for them. */
  endLive() {
    this.video.endAll();
  }

  /** Tries a live video address and gives its first picture. Trying the saved one again ends its refused login. */
  async testLive(input: CameraLiveTest): Promise<Buffer> {
    if (input.equipment_id) await this.equipmentRow(this.db, input.equipment_id);
    const saved = input.equipment_id ? await this.rowOf(this.db, input.equipment_id) : null;
    const source = liveSource(input.live_url, input.url, this.pickLogin(input.url, input.login, saved));
    const savedKey = savedLiveKey(saved);
    const same =
      saved && savedKey === liveKeyOf(saved.equipmentId, source) ? { id: saved.equipmentId, key: savedKey! } : null;
    try {
      // Small boards have one viewer at a time: while someone watches, that video is the proof.
      const playing = same && this.video.newest(same.key);
      const jpeg = playing ? await toPicture(playing) : await this.firstOf(source);
      if (same) this.liveRefused.delete(same.id);
      return jpeg;
    } catch (err) {
      if (same && err instanceof CameraError && err.reason === "login_refused") this.liveRefused.set(same.id, same.key);
      throw err;
    }
  }

  /** Before saving a connection: its live video must work, like its picture. */
  private async proveLive(liveUrl: string, url: string, login: CameraLogin) {
    try {
      await this.firstOf(liveSource(liveUrl, url, login));
    } catch (err) {
      throw err instanceof CameraError ? new CameraError(err.reason, true) : err;
    }
  }

  // ------------------------------------------------------------------------------------------ reading

  async equipmentRow(ex: Executor, id: string): Promise<EquipmentRow> {
    const [row] = await ex.select().from(equipment).where(eq(equipment.id, id));
    if (!row) throw new NotFoundError(EQUIPMENT_MESSAGES.noEquipment);
    if (row.kind !== "camera") throw invalid(CAMERA_MESSAGES.notCamera);
    return row;
  }

  async rowOf(ex: Executor, id: string): Promise<CameraRow | null> {
    const [row] = await ex.select().from(camera).where(eq(camera.equipmentId, id));
    return row ?? null;
  }

  /** A camera in use with an address. */
  private async inUse(ex: Executor, id: string): Promise<{ device: EquipmentRow; row: CameraRow }> {
    const device = await this.equipmentRow(ex, id);
    if (device.status !== "active") throw new ConflictError(CAMERA_MESSAGES.retired);
    const row = await this.rowOf(ex, id);
    if (!row) throw new NotFoundError(CAMERA_MESSAGES.notConnected);
    return { device, row };
  }

  info(row: CameraRow): CameraInfo {
    const live = this.entry(row);
    const last = live.frames.at(-1)?.at.toISOString() ?? null;
    const { timelapse_link: _, ...options } = optionsOf(row);
    return { ...this.stateOf(row, live), last_picture_at: last, ...options };
  }

  /** For equipment views: never asks a camera. */
  async infos(ex: Executor, ids: string[]): Promise<Map<string, CameraInfo>> {
    const rows = await ex.select().from(camera).where(inArray(camera.equipmentId, ids));
    return new Map(rows.map((r) => [r.equipmentId, this.info(r)]));
  }

  async detail(id: string): Promise<CameraDetail> {
    const device = await this.equipmentRow(this.db, id);
    const row = await this.rowOf(this.db, id);
    if (!row) throw new NotFoundError(CAMERA_MESSAGES.notConnected);
    return {
      ...this.info(row),
      timelapse_link: row.timelapseLink,
      url: row.url,
      live_url: row.liveUrl,
      login_kind: row.loginKind as CameraLoginKind,
      sees: await seenBy(this.db, device),
    };
  }

  /** The newest picture for a viewer, asking the camera when it is time. `now`: the grower tapped Try now. */
  async look(id: string, now = false): Promise<CameraLive> {
    const { row } = await this.inUse(this.db, id);
    const live = this.entry(row);
    const asked = this.refresh(row, live, { now });
    if (live.frames.length && !now) {
      let timer: NodeJS.Timeout | undefined;
      const patience = new Promise<void>((done) => {
        timer = setTimeout(done, this.timing.patienceMs);
      });
      // The answer still lands for the next look; a failure of ours then has nobody to tell.
      asked.catch(() => undefined);
      await Promise.race([asked, patience]).finally(() => clearTimeout(timer));
    } else await asked;
    const { state, error } = this.stateOf(row, live);
    const newest = live.frames.at(-1);
    const retries = live.failure && state !== "login_refused" && state !== "login_missing" && live.triedAt !== null;
    return {
      state,
      error,
      message: error && CAMERA_ERROR_MESSAGES[error],
      frame: newest
        ? {
            id: newest.id,
            at: newest.at.toISOString(),
            current: clockNow().getTime() - newest.at.getTime() < Math.max(CURRENT_MS, (row.showEveryS + 30) * 1_000),
            url: `/api/equipment/${id}/camera/frames/${newest.id}`,
          }
        : null,
      retry_at: retries ? new Date(live.triedAt! + this.timing.retryMs).toISOString() : null,
    };
  }

  /**
   * For a timelapse: a picture taken at `since` or later, under the same limits as a viewer's. Null when the camera
   * gives none now or is no longer in use.
   */
  async pictureSince(id: string, since: Date): Promise<{ jpeg: Buffer; at: Date } | null> {
    const row = await this.rowOf(this.db, id);
    if (!row) return null;
    const live = this.entry(row);
    await this.refresh(row, live, { notBefore: since });
    const newest = live.frames.at(-1);
    return newest && !live.failure && newest.at >= since ? newest : null;
  }

  /** A held picture of a camera; 410 when it has been let go. */
  async frame(id: string, frameId: string): Promise<Buffer> {
    await this.inUse(this.db, id);
    const frame = this.held(id, frameId);
    if (!frame) throw pictureGone();
    return frame.jpeg;
  }

  private held(id: string, frameId: string): Frame | undefined {
    return this.live.get(id)?.frames.find((f) => f.id === frameId);
  }

  // ------------------------------------------------------------------------------------------ the connection

  /** The login to use: the one typed, or the saved one when the address is still the same scheme, host and port. */
  private pickLogin(url: string, login: CameraLoginEdit, saved: CameraRow | null): CameraLogin {
    if (login.kind !== "keep") return login;
    if (saved?.loginKind === "none") return { kind: "none" };
    const kept = saved && new URL(saved.url).origin === new URL(url).origin ? loginOf(saved) : null;
    if (!kept) throw new CameraError("login_missing");
    return kept;
  }

  /**
   * Tries an address and login and gives the picture. Trying the saved connection again counts for the camera itself:
   * a picture ends its refused login, and it is shown to whoever looks.
   */
  async test(input: CameraTest): Promise<Buffer> {
    if (input.equipment_id) await this.equipmentRow(this.db, input.equipment_id);
    const saved = input.equipment_id ? await this.rowOf(this.db, input.equipment_id) : null;
    const login = this.pickLogin(input.url, input.login, saved);
    const same = saved && keyOf({ url: input.url, ...loginColumns(login) }) === keyOf(saved) ? saved : null;
    try {
      const picture = await this.picture(input.url, login);
      if (same) {
        const live = this.entry(same);
        this.addFrame(live, picture);
        live.triedAt = Date.now();
        await this.markRefused(same, false);
      }
      return picture.jpeg;
    } catch (err) {
      if (same) {
        const live = this.entry(same);
        await this.fail(same, live, err);
        live.triedAt = Date.now();
      }
      throw err;
    }
  }

  /** The picture that proved a connection is the first one shown. */
  private seed(row: CameraRow, picture: Picture) {
    this.live.delete(row.equipmentId);
    const live = this.entry(row);
    this.addFrame(live, picture);
    live.triedAt = Date.now();
    // Whoever watches goes on when the live address and its login stayed the same.
    this.video.end(row.equipmentId, savedLiveKey(row));
    this.liveRefused.delete(row.equipmentId);
  }

  /** Adds a camera. It is asked once here, so nothing is saved that doesn't give a picture. */
  async create(input: CameraCreate, today: string): Promise<EquipmentView> {
    const { connection, ...fields } = input;
    const { url, login, live_url: liveUrl = null, ...given } = connection;
    const options = withOptions(CAMERA_OPTION_DEFAULTS, given);
    const picture = await this.picture(url, login);
    if (liveUrl) await this.proveLive(liveUrl, url, login);
    const { id, row } = await this.db.transaction(async (tx) => {
      const made = await createEquipment(tx, { ...fields, kind: "camera" }, today);
      const [row] = await tx
        .insert(camera)
        .values({ equipmentId: made.id, url, liveUrl, ...loginColumns(login), ...optionColumns(options) })
        .returning();
      if (options.timelapse) await recordTimelapse(tx, { ...made, locationId: made.location_id }, true);
      return { id: made.id, row: row! };
    });
    this.seed(row, picture);
    return getEquipment(this.db, id);
  }

  /** Sets or changes a camera's addresses and login, asked once first like a new one's. */
  async connect(id: string, input: CameraConnection): Promise<EquipmentView> {
    await this.equipmentRow(this.db, id);
    const saved = await this.rowOf(this.db, id);
    const login = this.pickLogin(input.url, input.login, saved);
    const picture = await this.picture(input.url, login);
    const liveUrl = input.live_url === undefined ? (saved?.liveUrl ?? null) : input.live_url;
    if (liveUrl && liveKeyOf(id, liveSource(liveUrl, input.url, login)) !== savedLiveKey(saved))
      await this.proveLive(liveUrl, input.url, login);
    const row = await this.db.transaction(async (tx) => {
      const [device] = await tx.select().from(equipment).where(eq(equipment.id, id)).for("update");
      if (!device) throw new NotFoundError(EQUIPMENT_MESSAGES.noEquipment);
      if (device.kind !== "camera") throw invalid(CAMERA_MESSAGES.notCamera);
      const before = await this.rowOf(tx, id);
      const timelapse = input.timelapse ?? before?.timelapse ?? false;
      const connection = { url: input.url, liveUrl, ...loginColumns(login), refusedAt: null };
      const values = { timelapse, ...connection, updatedAt: clockNow() };
      const [row] = await tx
        .insert(camera)
        .values({ equipmentId: id, ...values })
        .onConflictDoUpdate({ target: camera.equipmentId, set: values })
        .returning();
      await record(tx, {
        action: "equipment.connect",
        target: { type: "equipment", id, label: device.name },
        placeId: device.locationId,
      });
      if (timelapse !== (before?.timelapse ?? false)) await recordTimelapse(tx, device, timelapse);
      return row!;
    });
    this.seed(row, picture);
    return getEquipment(this.db, id);
  }

  /** Changes some of a camera's options. Never asks the camera; its pictures stay. */
  async setOptions(id: string, patch: CameraPatch): Promise<CameraDetail> {
    await this.equipmentRow(this.db, id);
    await this.db.transaction(async (tx) => {
      const [device] = await tx.select().from(equipment).where(eq(equipment.id, id)).for("share");
      const [row] = await tx.select().from(camera).where(eq(camera.equipmentId, id)).for("update");
      if (!device || !row) throw new NotFoundError(CAMERA_MESSAGES.notConnected);
      const before = optionsOf(row);
      const after = withOptions(before, patch);
      const { timelapse, ...diff } = changes(before, after, OPTIONS) ?? {};
      // The page's address isn't for Activity, which every assistant can read.
      if (diff.timelapse_link) diff.timelapse_link = [!!before.timelapse_link, !!after.timelapse_link];
      if (!timelapse && !Object.keys(diff).length) return;
      await tx
        .update(camera)
        .set({ ...optionColumns(after), updatedAt: clockNow() })
        .where(eq(camera.equipmentId, id));
      if (timelapse) await recordTimelapse(tx, device, after.timelapse);
      if (Object.keys(diff).length)
        await record(tx, {
          action: "equipment.camera_options",
          target: { type: "equipment", id, label: device.name },
          placeId: device.locationId,
          data: { changes: diff },
        });
    });
    return this.detail(id);
  }

  // ------------------------------------------------------------------------------------------ saving a picture

  /**
   * The picture on the screen, ready to store: call it before a transaction (resizing takes a moment), then
   * `savePicture` in it. Null when it is no longer held.
   */
  async prepare(id: string, frameId: string): Promise<PreparedPicture | null> {
    const frame = this.held(id, frameId);
    return frame ? { img: await processImage(frame.jpeg), at: frame.at } : null;
  }

  /** Stores a prepared picture as an ordinary photo of one thing the camera looks at. */
  async savePicture(
    ex: Db | Tx,
    id: string,
    picture: PreparedPicture | null,
    save: Pick<CameraSave, "target" | "caption">,
    written: string[] = [],
  ): Promise<Photo> {
    const { device, row } = await this.inUse(ex, id);
    if (!row.savePictures) throw new ConflictError(CAMERA_MESSAGES.saveOff);
    if (!picture) throw pictureGone();
    return this.saveOn(ex, device, picture, save, written);
  }

  /** `savePicture` for a camera already looked up, retired ones included (their timelapse pictures). */
  async saveOn(
    ex: Db | Tx,
    device: EquipmentRow,
    picture: PreparedPicture,
    { target, caption }: Pick<CameraSave, "target" | "caption">,
    written: string[] = [],
  ): Promise<Photo> {
    if (!(await seenBy(ex, device)).some((s) => s.type === target.type && s.id === target.id))
      throw invalid(CAMERA_MESSAGES.notSeen);
    const taken = { taken_at: picture.at.toISOString(), ...(caption && { caption }) };
    return storePhoto(
      ex,
      this.photoDir,
      picture.img,
      { owner_type: target.type, owner_id: target.id, ...taken },
      written,
    );
  }

  /** For the assistant: a fresh picture under the same limits as the app's, saved at once. */
  async saveFresh(id: string, save: Pick<CameraSave, "target" | "caption">): Promise<Photo> {
    const { device, row } = await this.inUse(this.db, id);
    if (!row.savePictures) throw new ConflictError(CAMERA_MESSAGES.saveOff);
    if (!(await seenBy(this.db, device)).some((s) => s.type === save.target.type && s.id === save.target.id))
      throw invalid(CAMERA_MESSAGES.notSeen);
    const live = this.entry(row);
    await this.refresh(row, live, { soon: true });
    const { state, error } = this.stateOf(row, live);
    const newest = live.frames.at(-1);
    if (error) throw new CameraError(error);
    if (state !== "ok" || !newest) throw new ConflictError(CAMERA_MESSAGES.noPicture);
    return this.savePicture(this.db, id, { img: await processImage(newest.jpeg), at: newest.at }, save);
  }
}

export type PreparedPicture = { img: ProcessedImage; at: Date };
