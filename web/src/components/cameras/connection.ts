import {
  CAMERA_ERROR_MESSAGES,
  type CameraDetail,
  type CameraErrorReason,
  type CameraLoginEdit,
  type CameraLoginKind,
  CameraLoginSchema,
  cameraUrlProblem,
} from "@rhizel/shared";
import { useMutation } from "@tanstack/react-query";
import { testCamera, useObjectUrl } from "../../api/cameraQueries";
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
  /** The grower chose to type a new login over the saved one. */
  replace: boolean;
};

export type Saved = Pick<CameraDetail, "url" | "login_kind" | "state">;

export const draftOf = (saved?: Saved, replace = false): Draft => ({
  url: saved?.url ?? "",
  kind: saved?.login_kind ?? "none",
  username: "",
  password: "",
  token: "",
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
  const reason = (err.issues as { reason?: CameraErrorReason } | undefined)?.reason;
  if (!reason || !(reason in CAMERA_ERROR_MESSAGES)) return err.message;
  const local = reason === "unreachable" && isLocalName(url) ? ` ${S.localHint}` : "";
  const advice = S.advice[reason];
  return `${CAMERA_ERROR_MESSAGES[reason]}.${advice ? ` ${advice}` : ""}${local}`;
}

/**
 * Test picture. A good test counts only for exactly the address and login it was made with: change either and it
 * takes a new one.
 */
export function useCameraTest(equipmentId?: string) {
  const test = useMutation({
    mutationFn: (c: Connection) => testCamera({ ...c, ...(equipmentId ? { equipment_id: equipmentId } : {}) }),
  });
  const run = useSingleFlight(test);
  const src = useObjectUrl(test.data);
  return {
    run: run.mutate,
    pending: test.isPending,
    /** The address and login the answer is about. */
    key: test.variables ? JSON.stringify(test.variables) : null,
    ok: test.isSuccess,
    error: test.error && test.variables ? failureText(test.error, test.variables.url) : null,
    src,
  };
}
