import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { CameraLogin } from "@rhizel/shared";
import type { Address, CameraNet } from "./address.js";
import { answerChallenge, isStale } from "./auth.js";
import { CameraError } from "./error.js";
import { boundaryOf, MjpegParser } from "./mjpeg.js";

/** For everything one picture takes: the name lookup, the login's second request and the whole body. */
export const TOTAL_MS = 8_000;
export const MAX_BYTES = 10 * 1024 * 1024;

/** How long live video may go without a picture, its first one included. */
export const STALL_MS = 10_000;

export type FetchLimits = { totalMs?: number; maxBytes?: number };

/** Settles with `p`, or fails when the signal goes first (a name lookup can't be cancelled). */
function until<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** The one address this fetch connects to, checked. */
async function resolve(url: URL, net: CameraNet, signal: AbortSignal): Promise<Address> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  const found = family ? [{ address: host, family }] : await until(net.lookup(host), signal);
  if (!found.length) throw new CameraError("unreachable");
  const home = found.filter((a) => net.allowed(a.address));
  const pick = home.find((a) => a.family === 4) ?? home[0];
  if (!pick) throw new CameraError("address_refused");
  return pick;
}

const PICTURE = "image/*";
const VIDEO = "multipart/x-mixed-replace";

function ask(
  url: URL,
  at: Address,
  authorization: string | null,
  signal: AbortSignal,
  accept: string,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(url, {
      method: "GET",
      agent: false,
      signal,
      // Always the address that was checked: the name isn't looked up again (DNS rebinding).
      lookup: (_host, opts, done) => {
        if (opts.all) (done as unknown as (e: null, a: Address[]) => void)(null, [at]);
        else done(null, at.address, at.family);
      },
      headers: {
        accept,
        "accept-encoding": "identity",
        "user-agent": "Rhizel",
        ...(authorization && { authorization }),
      },
    });
    req.once("response", resolve);
    // Stays on: an aborted request can report more than one error.
    req.on("error", reject);
    // Always the last event. Some answers (101, a switch to another protocol) end without a response or an error.
    req.once("close", () => reject(new CameraError("unreachable")));
    req.end();
  });
}

const authHeaders = (res: IncomingMessage) =>
  res.rawHeaders.filter((_, i, all) => i % 2 === 1 && all[i - 1]!.toLowerCase() === "www-authenticate");

/**
 * A login goes only where it was asked for: a password after a 401 that names how, a token at once. It is given once
 * more only when the camera says the password was right and its Digest nonce had run out.
 */
async function askWithLogin(
  url: URL,
  at: Address,
  login: CameraLogin,
  signal: AbortSignal,
  accept: string,
): Promise<IncomingMessage> {
  const res = await ask(url, at, login.kind === "token" ? `Bearer ${login.token}` : null, signal, accept);
  if (res.statusCode !== 401 && res.statusCode !== 403) return res;
  res.destroy();
  if (login.kind === "none") throw new CameraError("login_needed");
  if (login.kind === "token") throw new CameraError("login_refused");
  let asked = res;
  for (let tries = 0; tries < 2; tries++) {
    const answer = asked.statusCode === 401 && answerChallenge(authHeaders(asked), login, url.pathname + url.search);
    if (!answer) break;
    asked = await ask(url, at, answer, signal, accept);
    if (asked.statusCode !== 401 && asked.statusCode !== 403) return asked;
    asked.destroy();
    if (asked.statusCode === 403 || !isStale(authHeaders(asked))) throw new CameraError("login_refused");
  }
  throw new CameraError(asked === res ? "login_unsupported" : "login_refused");
}

function checkStatus(res: IncomingMessage) {
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400) throw new CameraError("redirected");
  if (status < 200 || status >= 300) throw new CameraError("error_answer");
}

function checkAnswer(res: IncomingMessage, maxBytes: number) {
  checkStatus(res);
  const type = (res.headers["content-type"] ?? "").trim().toLowerCase();
  if (type.startsWith("multipart/") || type.startsWith("video/")) throw new CameraError("video_stream");
  if (type.startsWith("text/") || /^application\/(json|xml|xhtml\+xml|javascript)\b/.test(type))
    throw new CameraError("not_a_picture");
  if (Number(res.headers["content-length"] ?? 0) > maxBytes) throw new CameraError("bad_image");
}

async function readBody(res: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new CameraError("bad_image");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const HEADER_MAX_AGE_MS = 365 * 24 * 60 * 60_000;

/**
 * How long ago the camera says it took the picture, in ms: `Last-Modified` against the camera's own `Date`, so a
 * camera with a wrong clock still gives the right age. Null when it doesn't say, or says something impossible.
 */
function ageOf(res: IncomingMessage): number | null {
  const age = Date.parse(res.headers.date ?? "") - Date.parse(res.headers["last-modified"] ?? "");
  return age >= 0 && age < HEADER_MAX_AGE_MS ? age : null;
}

export type Fetched = { bytes: Buffer; ageMs: number | null; lastModified: string | null };

/** Certificate problems by Node's codes (self-signed, expired, another name, unknown issuer). */
const isCertificate = (err: unknown) =>
  /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/.test(String((err as { code?: unknown } | null)?.code ?? ""));

/** Anything else that went wrong, as the closest reason. */
const asCameraError = (err: unknown) =>
  err instanceof CameraError ? err : new CameraError(isCertificate(err) ? "untrusted_certificate" : "unreachable");

/**
 * One GET of a camera's address: the raw bytes, not yet known to be a picture, and how old the camera says they are.
 * Fails with a CameraError only, so nothing of the address, the login or the answer can end up in a message or a log.
 * Never follows a redirect.
 */
export async function fetchBytes(
  url: URL,
  login: CameraLogin,
  net: CameraNet,
  { totalMs = TOTAL_MS, maxBytes = MAX_BYTES }: FetchLimits = {},
): Promise<Fetched> {
  const signal = AbortSignal.timeout(totalMs);
  let res: IncomingMessage | null = null;
  try {
    const at = await resolve(url, net, signal);
    res = await askWithLogin(url, at, login, signal, PICTURE);
    checkAnswer(res, maxBytes);
    const ageMs = ageOf(res);
    const lastModified = ageMs === null ? null : res.headers["last-modified"]!;
    return { bytes: await readBody(res, maxBytes), ageMs, lastModified };
  } catch (err) {
    throw asCameraError(err);
  } finally {
    res?.destroy();
  }
}

export type VideoLimits = { stallMs?: number; maxFrame?: number };

/**
 * Plays a camera's MJPEG video until `signal` stops it: each picture goes to `onFrame`. Under the same rules as
 * `fetchBytes`. Only ever ends with a CameraError, also when the camera ends the video or sends no picture for a while.
 */
export async function playVideo(
  url: URL,
  login: CameraLogin,
  net: CameraNet,
  signal: AbortSignal,
  onFrame: (jpeg: Buffer) => void,
  { stallMs = STALL_MS, maxFrame }: VideoLimits = {},
): Promise<never> {
  const stalled = new AbortController();
  const either = AbortSignal.any([signal, stalled.signal]);
  const timer = setTimeout(() => stalled.abort(), stallMs);
  let res: IncomingMessage | null = null;
  try {
    const at = await resolve(url, net, either);
    res = await askWithLogin(url, at, login, either, VIDEO);
    checkStatus(res);
    const boundary = boundaryOf(res.headers["content-type"]);
    if (!boundary) throw new CameraError("not_a_video");
    const parser = new MjpegParser(boundary, maxFrame);
    for await (const chunk of res as AsyncIterable<Buffer>)
      for (const jpeg of parser.push(chunk)) {
        if (signal.aborted) break;
        timer.refresh();
        onFrame(jpeg);
      }
    throw new CameraError("no_frames");
  } catch (err) {
    throw res && !(err instanceof CameraError) ? new CameraError("no_frames") : asCameraError(err);
  } finally {
    clearTimeout(timer);
    res?.destroy();
  }
}
