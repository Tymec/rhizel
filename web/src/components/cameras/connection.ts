import {
  CAMERA_ERROR_MESSAGES,
  type CameraDetail,
  type CameraErrorReason,
  type CameraLoginEdit,
  type CameraLoginKind,
  CameraLoginSchema,
  cameraUrlProblem,
  liveUrlProblem,
} from "@rhizel/shared";
import { useMutation } from "@tanstack/react-query";
import { testCamera, testLiveVideo, useObjectUrl } from "../../api/cameraQueries";
import { ApiRequestError } from "../../api/client";
import { useSingleFlight } from "../../api/singleFlight";
import { strings } from "../../strings";
import { errorText } from "../SaveForm";

const S = strings.cameras;

/** The address and login as typed. */
export type Draft = {
  url: string;
  kind: CameraLoginKind;
  username: string;
  password: string;
  token: string;
  /** The live video address; empty for none. */
  live: string;
  /** The grower chose to type a new login over the saved one. */
  replace: boolean;
};

export type Saved = Pick<CameraDetail, "url" | "live_url" | "login_kind" | "state">;

export const draftOf = (saved?: Saved, replace = false): Draft => ({
  url: saved?.url ?? "",
  kind: saved?.login_kind ?? "none",
  username: "",
  password: "",
  token: "",
  live: saved?.live_url ?? "",
  replace,
});

const originOf = (url: string) => {
  try {
    return new URL(url.trim()).origin;
  } catch {
    return null;
  }
};

/** A saved login stays only for the same scheme, host and port (the server holds to this too). */
export const keeps = (d: Draft, saved?: Saved) =>
  saved !== undefined &&
  !d.replace &&
  saved.login_kind !== "none" &&
  saved.state !== "login_missing" &&
  d.kind === saved.login_kind &&
  originOf(d.url) === originOf(saved.url);

export type Connection = { url: string; login: CameraLoginEdit };
export type LiveTest = Connection & { live_url: string };

/** What a test or a save would send; null while something is still to be typed. */
export function connectionOf(d: Draft, saved?: Saved): Connection | null {
  const url = d.url.trim();
  if (cameraUrlProblem(url) !== null) return null;
  if (keeps(d, saved)) return { url, login: { kind: "keep" } };
  const ok = CameraLoginSchema.safeParse(typedLogin(d));
  return ok.success ? { url, login: ok.data } : null;
}

const typedLogin = (d: Draft) =>
  d.kind === "password"
    ? { kind: d.kind, username: d.username, password: d.password }
    : d.kind === "token"
      ? { kind: d.kind, token: d.token.trim() }
      : { kind: d.kind };

/** Whether the picture address and login are still the saved ones, which need no new test. */
const sameConnection = (d: Draft, saved?: Saved) =>
  saved !== undefined &&
  d.url.trim() === saved.url &&
  (keeps(d, saved) || (d.kind === "none" && saved.login_kind === "none"));

const liveChanged = (d: Draft, saved?: Saved) => d.live.trim() !== (saved?.live_url ?? "");

/** What a save sends of the live video address: nothing while it is as saved, null once it is cleared. */
export const liveEdit = (d: Draft, saved?: Saved): { live_url?: string | null } =>
  liveChanged(d, saved) ? { live_url: d.live.trim() || null } : {};

/** What a live video test would send; null while something is still to be typed. */
export function liveTestOf(d: Draft, c: Connection | null): LiveTest | null {
  const live_url = d.live.trim();
  return c && live_url && liveUrlProblem(live_url) === null ? { ...c, live_url } : null;
}

/** What a live test is about: the address, and the login with whose it is. The rest of the picture address isn't. */
const liveKey = (t: LiveTest) => JSON.stringify([t.live_url, t.login, originOf(t.url)]);

/**
 * Whether a save may be tried: what is new was tested. The server tries it all once more, so a live address that
 * stayed isn't asked for here when only the login changed.
 */
export const maySave = (d: Draft, saved: Saved | undefined, good: { picture: boolean; live: boolean }) =>
  (good.picture || (sameConnection(d, saved) && liveChanged(d, saved))) &&
  (!liveChanged(d, saved) || d.live.trim() === "" || good.live);

/** What's wrong with the login's fields that have something typed in them, in the schema's words. */
export function loginProblems(d: Draft): { username?: string; password?: string; token?: string } {
  const login = typedLogin(d);
  const result = CameraLoginSchema.safeParse(login);
  const problems: Record<string, string> = {};
  for (const issue of result.success ? [] : result.error.issues) {
    const field = String(issue.path[0]);
    if ((login as Partial<Record<string, string>>)[field]) problems[field] ??= issue.message;
  }
  return problems;
}

export const looksLikeHomeAssistant = (url: string) => /:8123\b|\/api\/camera_proxy|homeassistant/i.test(url);

const isLocalName = (url: string) => {
  try {
    return new URL(url.trim()).hostname.endsWith(".local");
  } catch {
    return false;
  }
};

/** A failed test or save, in the grower's words. */
export function failureText(err: unknown, url: string): string {
  if (!(err instanceof ApiRequestError) || err.code !== "camera_failed") return errorText(err);
  const { reason, live } = (err.issues ?? {}) as { reason?: CameraErrorReason; live?: boolean };
  if (!reason || !(reason in CAMERA_ERROR_MESSAGES)) return err.message;
  const local = reason === "unreachable" && isLocalName(url) ? ` ${S.localHint}` : "";
  const advice = S.advice[reason];
  const text = `${CAMERA_ERROR_MESSAGES[reason]}.${advice ? ` ${advice}` : ""}${local}`;
  return live ? S.aboutLive(text) : text;
}

/**
 * A test of something typed, which answers a picture. A good one counts only for exactly what it was made with:
 * change it and it takes a new one.
 */
function useTest<T>(ask: (typed: T) => Promise<Blob>, keyOf: (typed: T) => string, urlOf: (typed: T) => string) {
  const test = useMutation({ mutationFn: ask });
  const run = useSingleFlight(test);
  const src = useObjectUrl(test.data);
  const key = test.variables === undefined ? null : keyOf(test.variables);
  return {
    run: run.mutate,
    pending: test.isPending,
    /** Whether anything was tested yet. */
    tried: key !== null,
    /** Whether the answer is about this. */
    isFor: (typed: T | null) => typed !== null && keyOf(typed) === key,
    passed: (typed: T | null) => typed !== null && test.isSuccess && keyOf(typed) === key,
    error: test.error && test.variables !== undefined ? failureText(test.error, urlOf(test.variables)) : null,
    src,
  };
}
export type Test<T> = ReturnType<typeof useTest<T>>;

const ofCamera = (id?: string) => (id ? { equipment_id: id } : {});

/** Test picture. */
export const useCameraTest = (equipmentId?: string) =>
  useTest<Connection>(
    (c) => testCamera({ ...c, ...ofCamera(equipmentId) }),
    (c) => JSON.stringify(c),
    (c) => c.url,
  );

/** Test live video. */
export const useLiveTest = (equipmentId?: string) =>
  useTest<LiveTest>(
    (t) => testLiveVideo({ ...t, ...ofCamera(equipmentId) }),
    liveKey,
    (t) => t.live_url,
  );
