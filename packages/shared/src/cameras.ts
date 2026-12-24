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

/** One picture address, without a login in it. The fragment never goes to a camera and is dropped. */
export const CameraUrlSchema = z
  .string()
  .trim()
  .superRefine((raw, ctx) => {
    const message = cameraUrlProblem(raw);
    if (message) ctx.addIssue({ code: "custom", message });
  })
  .transform((raw) => {
    if (cameraUrlProblem(raw)) return raw;
    const url = new URL(raw);
    url.hash = "";
    return url.href;
  });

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
  /** Keep a timelapse; left out, it stays as it is. */
  timelapse: z.boolean().optional(),
});
export type CameraConnection = z.infer<typeof CameraConnectionSchema>;

/** POST /api/cameras/test: answers the picture itself (image/jpeg). `equipment_id` goes with a kept login. */
export const CameraTestSchema = CameraConnectionSchema.omit({ timelapse: true })
  .extend({ equipment_id: z.uuid().optional() })
  .refine((t) => t.login.kind !== "keep" || t.equipment_id !== undefined, {
    path: ["equipment_id"],
    message: "Say which camera's login to keep",
  });
export type CameraTest = z.infer<typeof CameraTestSchema>;

/** POST /api/cameras: the equipment (its kind is camera) and its connection, tried once before both are saved. */
export const CameraCreateSchema = EquipmentBase.omit({ kind: true }).extend({
  connection: z.strictObject({
    url: CameraUrlSchema,
    login: CameraLoginSchema,
    /** Keep a timelapse; off when left out. */
    timelapse: z.boolean().optional(),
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

/** PATCH /api/equipment/:id/camera: the switch alone, without asking the camera. */
export const CameraPatchSchema = z.strictObject({ timelapse: z.boolean() });
export type CameraPatch = z.infer<typeof CameraPatchSchema>;

/** The hours pictures are taken when no light on a schedule reaches what the camera sees: the last one is at 19:00. */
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

/** On every equipment view, assistants included: never the address or anything of the login. */
export type CameraInfo = {
  state: CameraState;
  error: CameraErrorReason | null;
  /** When the newest picture still held was taken; null when there is none. */
  last_picture_at: string | null;
};
export type CameraFrame = {
  id: string;
  /** When it was taken: the camera's own word where it gives one, else when it was asked for. */
  at: string;
  /** Taken within the last minute. */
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
  url: string;
  login_kind: CameraLoginKind;
  /** Whether it keeps a timelapse. */
  timelapse: boolean;
  /** What it looks at now: the things a picture can be saved on. */
  sees: CameraSeen[];
};

export type TimelapsePicture = {
  id: string;
  /** The full hour it stands for. */
  hour_at: string;
  /** When it was taken, some minutes later at most. */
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
  /** `taken_at` of the oldest and the newest picture. */
  first_at: string | null;
  last_at: string | null;
  /** The lights on a schedule that reach what it sees; with none, `hours` is TIMELAPSE_HOURS. */
  lights: { id: string; name: string; on_at: string; off_at: string }[];
  /** Pictures are taken on every full hour in these, `to` left out (local times; may run past midnight). */
  hours: { from: string; to: string }[];
  /**
   * The full hour of the next picture; a few minutes back when it is being taken now. Null when none will be: switched
   * off, not in use, or the login is refused or missing.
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
