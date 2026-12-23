import { createHash, randomBytes } from "node:crypto";

/** One `WWW-Authenticate` challenge: its scheme and parameters, names in lower case. */
export type Challenge = { scheme: string; params: Record<string, string> };

/**
 * Every challenge in the headers. One header may hold several, separated by the same commas as their parameters: a
 * word without `=` starts the next challenge.
 */
export function parseChallenges(headers: string[]): Challenge[] {
  const out: Challenge[] = [];
  for (const header of headers) {
    const part = /[\s,]*([\w!#$%&'*+\-.^`|~]+)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"]*)))?/y;
    let current: Challenge | null = null;
    for (let m = part.exec(header); m; m = part.exec(header)) {
      const name = m[1]!.toLowerCase();
      const value = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : m[3];
      if (value === undefined) {
        current = { scheme: name, params: {} };
        out.push(current);
      } else if (current) current.params[name] = value;
    }
  }
  return out;
}

const HASHES: Record<string, "md5" | "sha256"> = { md5: "md5", "sha-256": "sha256" };

type Digest = { hash: "md5" | "sha256"; session: boolean; qop: "auth" | null; params: Record<string, string> };

function digestOf(c: Challenge): Digest | null {
  if (c.scheme !== "digest" || c.params.realm === undefined || !c.params.nonce) return null;
  const algorithm = (c.params.algorithm ?? "MD5").toLowerCase();
  const session = algorithm.endsWith("-sess");
  const hash = HASHES[session ? algorithm.slice(0, -5) : algorithm];
  if (!hash) return null;
  const offered = c.params.qop?.split(",").map((q) => q.trim().toLowerCase());
  // Only auth-int offered: not supported. No qop at all is the old form some cameras still use.
  if (offered && !offered.includes("auth")) return null;
  return { hash, session, qop: offered ? "auth" : null, params: c.params };
}

/** The password was right, only the nonce it was made with had run out (RFC 7616, 3.3). */
export const isStale = (headers: string[]): boolean =>
  parseChallenges(headers).some((c) => c.scheme === "digest" && c.params.stale?.toLowerCase() === "true");

/** A header value holds one byte per character: UTF-8 text is passed byte by byte. */
const headerText = (s: string) => Buffer.from(s, "utf8").toString("latin1");
const quoted = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

function digestHeader(d: Digest, user: string, password: string, uri: string, cnonce: string): string {
  const h = (s: string) => createHash(d.hash).update(s, "utf8").digest("hex");
  const { realm, nonce, opaque, algorithm } = d.params as { realm: string; nonce: string } & Record<string, string>;
  // Header values came in as one byte per character; hash the bytes the camera sent.
  const text = (s: string) => Buffer.from(s, "latin1").toString("utf8");
  const nc = "00000001";
  const base = h(`${user}:${text(realm)}:${password}`);
  const ha1 = d.session ? h(`${base}:${nonce}:${cnonce}`) : base;
  const ha2 = h(`GET:${uri}`);
  const response = h(d.qop ? `${ha1}:${nonce}:${nc}:${cnonce}:${d.qop}:${ha2}` : `${ha1}:${nonce}:${ha2}`);
  return [
    `Digest username=${headerText(quoted(user))}`,
    `realm=${quoted(realm)}`,
    `nonce=${quoted(nonce)}`,
    `uri=${quoted(uri)}`,
    ...(algorithm ? [`algorithm=${algorithm}`] : []),
    `response="${response}"`,
    ...(opaque !== undefined ? [`opaque=${quoted(opaque)}`] : []),
    ...(d.qop ? [`qop=${d.qop}`, `nc=${nc}`] : []),
    ...(d.qop || d.session ? [`cnonce="${cnonce}"`] : []),
  ].join(", ");
}

/**
 * The Authorization header for a user name and password: Digest with SHA-256, else with MD5, else Basic, by what the
 * camera asks for. Null when it asks for none of them. Only one is ever tried: a second guess counts towards a lockout.
 */
export function answerChallenge(
  headers: string[],
  login: { username: string; password: string },
  uri: string,
  cnonce = randomBytes(16).toString("hex"),
): string | null {
  const challenges = parseChallenges(headers);
  const digests = challenges.map(digestOf).filter((d) => d !== null);
  const digest = digests.find((d) => d.hash === "sha256") ?? digests[0];
  if (digest) return digestHeader(digest, login.username, login.password, uri, cnonce);
  if (challenges.some((c) => c.scheme === "basic"))
    return `Basic ${Buffer.from(`${login.username}:${login.password}`, "utf8").toString("base64")}`;
  return null;
}
