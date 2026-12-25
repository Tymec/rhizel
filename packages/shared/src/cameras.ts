import { z } from "zod";
import { EquipmentBase } from "./gear.js";

/**
 * Cameras: equipment of kind `camera` with one address that returns a still picture. A camera only looks: no alert,
 * rule, task or safety code reads one (docs/spec/07 section 1).
 */

export const CAMERA_LOGIN_KINDS = ["none", "password", "token"] as const;
export type CameraLoginKind = (typeof CAMERA_LOGIN_KINDS)[number];

/** `waiting`: nothing was asked of it yet (it is only asked while someone looks). `login_missing`: after a restore. */
export const CAMERA_STATES = [
  "ok",
  "waiting",
  "unreachable",
  "login_refused",
  "login_missing",
  "not_a_picture",
] as const;
export type CameraState = (typeof CAMERA_STATES)[number];

/** Why there is no picture, each with its own message. */
export const CAMERA_ERRORS = [
  /** A web page or text. */
  "not_a_picture",
  /** Nothing answered in time. */
  "unreachable",
  /** The login was given and refused. */
  "login_refused",
  /** It asks for a login and none was given. */
  "login_needed",
  /** It asks for a login in a way Rhizel can't use (neither Basic nor Digest for a password). */
  "login_unsupported",
  /** The saved login can't be used: there is none (after a restore), or the address is another host's. Type it again. */
  "login_missing",
  "video_stream",
  /** Too big, or not a readable image. */
  "bad_image",
  /** Not a home network address. */
  "address_refused",
  /** It sends the reader to another address, which is never followed. */
  "redirected",
  /** An error status other than a refused login. */
  "error_answer",
  /** https with a certificate this server doesn't trust. */
  "untrusted_certificate",
  /** Live video: a web page, one picture or another kind of video. */
  "not_a_video",
  /** Live video: it answered, but no picture came through in time or they stopped. */
  "no_frames",
  /** Live video: it asks for a login, and the one given is another host's. */
  "live_login_host",
] as const;
export type CameraErrorReason = (typeof CAMERA_ERRORS)[number];

export const CAMERA_ERROR_MESSAGES: Record<CameraErrorReason, string> = {
  not_a_picture: "That address shows a web page, not a picture",
  unreachable: "Nothing answered at that address",
  login_refused: "The camera refused the login",
  login_needed: "The camera asks for a login",
  login_unsupported: "The camera asks for a kind of login Rhizel can't use",
  login_missing: "Type the camera's login again",
  video_stream: "That address is a video stream. Use the camera's still picture address",
  bad_image: "The picture is too big or can't be read",
  address_refused: "That address isn't on your home network",
  redirected: "That address sends on to another one. Use the address it ends up at",
  error_answer: "The camera answered with an error, not a picture",
  untrusted_certificate: "The camera's https certificate isn't trusted. Try its http address",
  not_a_video: "That address gives no MJPEG video",
  no_frames: "No video came from that address",
  live_login_host: "That address asks for a login. The login is only sent to the picture address's host",
};

/**
 * The state a failed fetch leaves the camera in. Only a login that was sent and refused is `login_refused` and never
 * tried again by itself; without one there is nothing to be locked out for, and a busy camera may just say 403.
 */
export const CAMERA_STATE_AFTER: Record<CameraErrorReason, Exclude<CameraState, "ok" | "waiting">> = {
  not_a_picture: "not_a_picture",
  unreachable: "unreachable",
  login_refused: "login_refused",
  login_needed: "not_a_picture",
  login_unsupported: "not_a_picture",
  login_missing: "login_missing",
  video_stream: "not_a_picture",
  bad_image: "not_a_picture",
  address_refused: "unreachable",
  redirected: "not_a_picture",
  error_answer: "not_a_picture",
  untrusted_certificate: "unreachable",
  // Live video never changes the camera's state: its pictures go on.
  not_a_video: "not_a_picture",
  no_frames: "unreachable",
  live_login_host: "not_a_picture",
};

export const CAMERA_MESSAGES = {
  badUrl: "Give a full address starting with http:// or https://",
  loginInUrl: "Leave the user name and password out of the address and fill in the login instead",
  notCamera: "That equipment isn't a camera",
  notConnected: "That camera has no picture address yet",
  retired: "That camera isn't in use",
  pictureGone: "That picture is no longer held. Take the newest one",
  notSeen: "The camera doesn't look at that",
  noPicture: "There is no picture from that camera yet",
  kindFixed: "A camera with a picture address stays a camera. Delete it and add the new equipment instead",
  badUsername: "A user name can't have a colon or control characters",
  badPassword: "A password can't have control characters",
  badToken: "A token has no spaces or special characters",
  noStill: "That picture is no longer in the timelapse",
  saveOff: "Saving pictures is switched off for this camera. Switch it on in the camera's options",
  noChange: "Give at least one option to change",
  rtspTitle: "This is an RTSP address",
  rtspText: "Rhizel can not play it. Look for an MJPEG address in the camera's settings.",
  noLiveUrl: "That camera has no live video address",
  liveFull: "Too many screens are watching live video. Stop one first",
} as const;

/** The one global this package needs that every browser and Node have (it is built without either's types). */
type ParsedUrl = { protocol: string; username: string; password: string; hash: string; href: string };
declare const URL: new (raw: string) => ParsedUrl;

/** What's wrong with a camera address on its face, or null. Which host it names is checked when it is asked. */
export function cameraUrlProblem(raw: string): string | null {
  if (raw.length > 2000 || !/^https?:\/\//i.test(raw)) return CAMERA_MESSAGES.badUrl;
  let url: ParsedUrl;
  try {
    url = new URL(raw);
  } catch {
    return CAMERA_MESSAGES.badUrl;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return CAMERA_MESSAGES.badUrl;
  // `http://@host` parses to an empty user name: the text is checked too.
  if (url.username || url.password || /^https?:\/\/[^/?#]*@/i.test(raw)) return CAMERA_MESSAGES.loginInUrl;
  return null;
}

/** Whether it is the kind of video address cameras list most and Rhizel can't play. */
export const isRtspUrl = (raw: string) => /^\s*rtsps?:/i.test(raw);

/** What's wrong with a live video address: the same as a picture address, and RTSP by name. */
export const liveUrlProblem = (raw: string): string | null =>
  isRtspUrl(raw) ? `${CAMERA_MESSAGES.rtspTitle}. ${CAMERA_MESSAGES.rtspText}` : cameraUrlProblem(raw);

/** An address the server asks, without a login in it. The fragment never goes to a camera and is dropped. */
const askedUrl = (problem: (raw: string) => string | null) =>
  z
    .string()
    .trim()
    .superRefine((raw, ctx) => {
      const message = problem(raw);
      if (message) ctx.addIssue({ code: "custom", message });
    })
    .transform((raw) => {
      if (problem(raw)) return raw;
      const url = new URL(raw);
      url.hash = "";
      return url.href;
    });

/** One picture address. */
export const CameraUrlSchema = askedUrl(cameraUrlProblem);
/** One address of an MJPEG video. */
export const LiveUrlSchema = askedUrl(liveUrlProblem);

/** The page where a camera's own timelapse is watched: only kept and shown, never asked. `#` parts stay. */
export const PageLinkSchema = z
  .string()
  .trim()
  .superRefine((raw, ctx) => {
    const message = cameraUrlProblem(raw);
    if (message) ctx.addIssue({ code: "custom", message });
  })
  .transform((raw) => (cameraUrlProblem(raw) ? raw : new URL(raw).href));

/** Seconds between pictures while someone looks: the choices offered, and the limits of another one. */
export const SHOW_EVERY_S = [5, 10, 30, 60] as const;
export const SHOW_EVERY_LIMITS = { min: 2, max: 3600 } as const;
/** Minutes between timelapse pictures. 1440 is once a day, the picture nearest 12:00 while the light is on. */
export const TIMELAPSE_EVERY_MIN = [60, 180, 1440] as const;
export const TIMELAPSE_EVERY_LIMITS = { min: 10, max: 1440 } as const;
/** Days a timelapse keeps every picture. */
export const KEEP_DAYS = [30, 90] as const;
export const KEEP_DAYS_LIMITS = { min: 1, max: 3650 } as const;

/** What a camera shows and keeps. Nothing here is needed to look at it, and nothing asks the camera. */
export const CameraOptionsSchema = z.strictObject({
  show_every_s: z.number().int().min(SHOW_EVERY_LIMITS.min).max(SHOW_EVERY_LIMITS.max),
  /** Whether its picture on the screen can be saved as a photo. Timelapse pictures always can. */
  save_pictures: z.boolean(),
  timelapse: z.boolean(),
  timelapse_every_min: z.number().int().min(TIMELAPSE_EVERY_LIMITS.min).max(TIMELAPSE_EVERY_LIMITS.max),
  keep_days: z.number().int().min(KEEP_DAYS_LIMITS.min).max(KEEP_DAYS_LIMITS.max),
  /** After `keep_days`: keep one picture a day, or none. */
  then_daily: z.boolean(),
  /** Whether backups hold its timelapse pictures. */
  in_backups: z.boolean(),
  /** The page of a timelapse the camera makes itself; null for none. */
  timelapse_link: PageLinkSchema.nullable(),
});
export type CameraOptions = z.infer<typeof CameraOptionsSchema>;

/** A new camera only shows. */
export const CAMERA_OPTION_DEFAULTS: CameraOptions = {
  show_every_s: 5,
  save_pictures: false,
  timelapse: false,
  timelapse_every_min: 60,
  keep_days: 90,
  then_daily: true,
  in_backups: false,
  timelapse_link: null,
};

/** Visible text: no control characters (they can't go in a header). */
const isPrintable = (s: string) => ![...s].some((c) => c < " " || c === "\u007f");

const PasswordLogin = z.strictObject({
  kind: z.literal("password"),
  username: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => isPrintable(s) && !s.includes(":"), CAMERA_MESSAGES.badUsername),
  password: z.string().min(1).max(500).refine(isPrintable, CAMERA_MESSAGES.badPassword),
});
const TokenLogin = z.strictObject({
  kind: z.literal("token"),
  token: z
    .string()
    .trim()
    .min(1)
    .max(4000)
    .regex(/^[\x21-\x7e]+$/, CAMERA_MESSAGES.badToken),
});
const NoLogin = z.strictObject({ kind: z.literal("none") });
/** The saved login, unseen. Only for the same scheme, host and port: another one needs the login typed again. */
const KeepLogin = z.strictObject({ kind: z.literal("keep") });

export const CameraLoginSchema = z.discriminatedUnion("kind", [NoLogin, PasswordLogin, TokenLogin]);
export type CameraLogin = z.infer<typeof CameraLoginSchema>;
export const CameraLoginEditSchema = z.discriminatedUnion("kind", [NoLogin, PasswordLogin, TokenLogin, KeepLogin]);
export type CameraLoginEdit = z.infer<typeof CameraLoginEditSchema>;

/** PUT /api/equipment/:id/camera: tried once before it is saved. */
export const CameraConnectionSchema = z.strictObject({
  url: CameraUrlSchema,
  login: CameraLoginEditSchema,
  /** Null for none; left out, it stays as it is. Tried too when it, or the login it gets, is new. */
  live_url: LiveUrlSchema.nullable().optional(),
  /** Keep a timelapse; left out, it stays as it is. */
  timelapse: z.boolean().optional(),
});
export type CameraConnection = z.infer<typeof CameraConnectionSchema>;

const TestFields = CameraConnectionSchema.omit({ timelapse: true, live_url: true }).extend({
  equipment_id: z.uuid().optional(),
});
const saysWhichLogin = (t: z.infer<typeof TestFields>) => t.login.kind !== "keep" || t.equipment_id !== undefined;
const WHICH_LOGIN = { path: ["equipment_id"], message: "Say which camera's login to keep" };
/** POST /api/cameras/test: answers the picture itself (image/jpeg). `equipment_id` goes with a kept login. */
export const CameraTestSchema = TestFields.refine(saysWhichLogin, WHICH_LOGIN);
export type CameraTest = z.infer<typeof CameraTestSchema>;
/** POST /api/cameras/test-live: answers the first picture of the video. `url` says whose the login is. */
export const CameraLiveTestSchema = TestFields.extend({ live_url: LiveUrlSchema }).refine(saysWhichLogin, WHICH_LOGIN);
export type CameraLiveTest = z.infer<typeof CameraLiveTestSchema>;

/** POST /api/cameras: the equipment (its kind is camera) and its connection, tried once before both are saved. */
export const CameraCreateSchema = EquipmentBase.omit({ kind: true }).extend({
  connection: z.strictObject({
    url: CameraUrlSchema,
    login: CameraLoginSchema,
    live_url: LiveUrlSchema.nullable().optional(),
    /** Each one left out starts as in CAMERA_OPTION_DEFAULTS. */
    ...CameraOptionsSchema.partial().shape,
  }),
});
export type CameraCreate = z.input<typeof CameraCreateSchema>;

/** At most this many cameras that announce themselves over MQTT are listed. */
export const CAMERAS_FOUND_MAX = 20;
/** A camera heard on the broker: what it says about itself, not yet checked by asking it. */
export type CameraFound = { name: string; url: string };
/** GET /api/cameras/found, for the app only. */
export type CamerasFoundView = { cameras: CameraFound[] };

/** What a picture can be saved on: things the camera looks at now. */
export const CAMERA_SAVE_TARGETS = ["plant", "system", "vessel", "batch"] as const;
export type CameraSaveTarget = (typeof CAMERA_SAVE_TARGETS)[number];
/** POST /api/equipment/:id/camera/save: `frame` is the id of the picture on the screen. */
export const CameraSaveSchema = z.strictObject({
  frame: z.string().min(1).max(64),
  target: z.strictObject({ type: z.enum(CAMERA_SAVE_TARGETS), id: z.uuid() }),
  caption: z.string().trim().max(500).optional(),
});
export type CameraSave = z.infer<typeof CameraSaveSchema>;

/** PATCH /api/equipment/:id/camera: any of its options, without asking the camera. */
export const CameraPatchSchema = CameraOptionsSchema.partial().refine(
  (p) => Object.values(p).some((v) => v !== undefined),
  CAMERA_MESSAGES.noChange,
);
export type CameraPatch = z.infer<typeof CameraPatchSchema>;

/** The hours pictures are taken when no light on a schedule reaches what the camera sees; hourly, the last is at 19:00. */
export const TIMELAPSE_HOURS = { from: "08:00", to: "20:00" } as const;
/** `day`: the picture nearest noon of each day. `hour`: every picture. */
export const TIMELAPSE_MODES = ["day", "hour"] as const;
export type TimelapseMode = (typeof TIMELAPSE_MODES)[number];
/** GET …/camera/timelapse/pictures: oldest first. `from` and `to` are whole days in the app's time zone. */
export const TimelapseQuerySchema = z.strictObject({
  mode: z.enum(TIMELAPSE_MODES).default("day"),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** The previous answer's `next`. */
  after: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type TimelapseQuery = z.infer<typeof TimelapseQuerySchema>;
/** POST …/camera/timelapse/pictures/:picture/save: as an ordinary photo of a thing the camera looks at now. */
export const TimelapseSaveSchema = CameraSaveSchema.omit({ frame: true });
export type TimelapseSave = z.infer<typeof TimelapseSaveSchema>;

/** Rough size of one timelapse picture, for an estimate before there are any. */
export const TIMELAPSE_PICTURE_BYTES = 200_000;

export type TimelapseEstimate = {
  pictures_a_day: number;
  /** Pictures and bytes once `keep_days` days are full. */
  pictures: number;
  bytes: number;
  /** What every day after that adds: one picture, or nothing. */
  bytes_a_day_after: number;
};
/** About how much a timelapse takes. `light_hours`: hours a day pictures are taken (0 to 24). */
export function estimateTimelapse(
  o: Pick<CameraOptions, "timelapse_every_min" | "keep_days" | "then_daily"> & {
    light_hours: number;
    /** The mean size of the pictures there are. */
    picture_bytes?: number;
  },
): TimelapseEstimate {
  const size = Math.max(0, o.picture_bytes ?? TIMELAPSE_PICTURE_BYTES);
  const hours = Math.min(24, Math.max(0, o.light_hours));
  // A light that is on at all gives at least one picture a day.
  const perDay = hours === 0 ? 0 : Math.max(1, Math.round((hours * 60) / o.timelapse_every_min));
  const pictures = perDay * o.keep_days;
  return {
    pictures_a_day: perDay,
    pictures,
    bytes: Math.round(pictures * size),
    bytes_a_day_after: o.then_daily && perDay > 0 ? Math.round(size) : 0,
  };
}

/** What happens when the timelapses of all cameras together reach the limit. Saved photos never count. */
export const CAMERA_STORAGE_ACTIONS = ["stop", "delete_oldest", "warn"] as const;
export type CameraStorageAction = (typeof CAMERA_STORAGE_ACTIONS)[number];
/** In MB of 1024 x 1024 bytes: the choices offered, and the limits of another one (100 MB to 1 TB). */
export const CAMERA_STORAGE_MB = [500, 1024, 2048, 5120] as const;
export const CAMERA_STORAGE_LIMITS = { min: 100, max: 1024 * 1024 } as const;
export const CAMERA_STORAGE_DEFAULT_MB = 1024;
/** With less than this free on the photos disk no timelapse picture is taken, whatever the limit says. */
export const CAMERA_DISK_FLOOR_BYTES = 2 * 1024 ** 3;

/** `limit`: the cameras' limit is reached. `disk`: the photos disk is nearly full (this one always stops). */
export type CameraStorageState = {
  reason: "limit" | "disk";
  since: string;
  /** Whether no new timelapse pictures are taken. They start again by themselves when there is room. */
  stopped: boolean;
};
/** GET /api/cameras/storage, for the app only. */
export type CameraStorageView = {
  limit_bytes: number;
  at_limit: CameraStorageAction;
  used_bytes: number;
  pictures: number;
  /** Every camera that has timelapse pictures, the one with most bytes first. */
  cameras: { equipment_id: string; name: string; active: boolean; pictures: number; bytes: number }[];
  /** The photos disk; null when it can't be read. */
  disk: { free_bytes: number; total_bytes: number } | null;
  disk_floor_bytes: number;
  /** Null while there is room, or while no camera keeps a timelapse. */
  state: CameraStorageState | null;
};

/** Ways to free up space, each for one camera's timelapse. Photos saved from it stay. */
export const CAMERA_SPACE_ACTIONS = ["keep_daily", "older_than_30", "all"] as const;
export type CameraSpaceAction = (typeof CAMERA_SPACE_ACTIONS)[number];
export const SPACE_OLD_DAYS = 30;
/** POST /api/equipment/:id/camera/space: deletes, and answers what it freed (CameraSpace). */
export const CameraSpaceSchema = z.strictObject({ action: z.enum(CAMERA_SPACE_ACTIONS) });
export type CameraSpace = { pictures: number; bytes: number };
/** GET /api/equipment/:id/camera/space: what there is, and what each action would free now. */
export type CameraSpaceView = CameraSpace & { frees: Record<CameraSpaceAction, CameraSpace> };

/**
 * On every equipment view, assistants included, with its options (read only for them): never an address (its own
 * timelapse's page can hold a key too) or anything of the login.
 */
export type CameraInfo = Omit<CameraOptions, "timelapse_link"> & {
  state: CameraState;
  error: CameraErrorReason | null;
  /** When the newest picture still held was taken; null when there is none. */
  last_picture_at: string | null;
};
export type CameraFrame = {
  id: string;
  /** When it was taken: the camera's own word where it gives one, else when it was asked for. */
  at: string;
  /** Taken within the last minute, or within `show_every_s` when that is longer. */
  current: boolean;
  /** Its image, while it is held (some minutes). */
  url: string;
};
/** GET /api/equipment/:id/camera/live and POST …/camera/try. `frame` is the last good picture, whatever the state. */
export type CameraLive = {
  state: CameraState;
  error: CameraErrorReason | null;
  message: string | null;
  frame: CameraFrame | null;
  /** When it is asked again by itself after a failure; null when it isn't (all well, or the login needs the grower). */
  retry_at: string | null;
};
export type CameraSeen = { type: CameraSaveTarget; id: string; name: string };
/** GET /api/equipment/:id/camera, for the app only. The login's user name and secret are never answered. */
export type CameraDetail = CameraInfo & {
  timelapse_link: string | null;
  url: string;
  live_url: string | null;
  login_kind: CameraLoginKind;
  /** What it looks at now: the things a picture can be saved on. */
  sees: CameraSeen[];
};

export type TimelapsePicture = {
  id: string;
  /** The time it stands for: a full hour, or another step of the camera's interval. */
  hour_at: string;
  /** When it was taken: minutes later at most, up to two hours for pictures far apart. */
  taken_at: string;
  width: number;
  height: number;
  /** Its image, which never changes. */
  url: string;
};
/** GET /api/equipment/:id/camera/timelapse */
export type TimelapseSummary = {
  on: boolean;
  count: number;
  /** The size of its pictures together. */
  bytes: number;
  /** Set while no camera takes timelapse pictures because storage is full. */
  stopped: CameraStorageState | null;
  /** `taken_at` of the oldest and the newest picture. */
  first_at: string | null;
  last_at: string | null;
  /** The lights on a schedule that reach what it sees; with none, `hours` is TIMELAPSE_HOURS. */
  lights: { id: string; name: string; on_at: string; off_at: string }[];
  /** Pictures are taken in these, `to` left out (local times; may run past midnight). */
  hours: { from: string; to: string }[];
  /**
   * The time of the next picture; already past when it is being taken now. Null when none will be: switched off,
   * not in use, storage is full, or the login is refused or missing.
   */
  next_at: string | null;
};
export type TimelapsePage = {
  pictures: TimelapsePicture[];
  /** Pictures in the range, all pages together. */
  total: number;
  /** `after` for the next page; null on the last one. */
  next: string | null;
};
/** GET /api/cameras/timelapses: each camera that has pictures, the newest first (for the Gallery). */
export type TimelapseListItem = {
  equipment_id: string;
  name: string;
  /** In use, not retired. */
  active: boolean;
  on: boolean;
  count: number;
  first_at: string;
  last_at: string;
  latest: TimelapsePicture;
};
export type TimelapseList = { timelapses: TimelapseListItem[] };
