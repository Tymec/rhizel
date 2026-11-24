/**
 * CHANGELOG.md in one fixed shape (design: versioning §Changelog), read by the app:
 *
 *   # Changelog
 *   ## Coming next          (optional, first)
 *   - one line per change
 *   ## 0.2.0 — 2026-12-01   (newest first, an em dash between version and date)
 *   - …
 *
 * Anything else throws, naming the line, so a broken changelog fails the tests rather than the app.
 */
export type ChangelogRelease = { version: string; date: string; items: string[] };
export type Changelog = { upcoming: string[]; releases: ChangelogRelease[] };

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const RELEASE = /^## (\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})$/;

export function parseChangelog(md: string): Changelog {
  const out: Changelog = { upcoming: [], releases: [] };
  let section: string[] | null = null;
  let sawTitle = false;
  const fail = (n: number, why: string): never => {
    throw new Error(`CHANGELOG.md line ${n}: ${why}`);
  };
  const lines = md.split("\n");
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const n = i + 1;
    if (line === "") return;
    if (line === "# Changelog") {
      if (sawTitle || section) fail(n, "the title comes once, first");
      sawTitle = true;
      return;
    }
    if (!sawTitle) fail(n, "start with “# Changelog”");
    if (line === "## Coming next") {
      if (section) fail(n, "“Coming next” comes before every release");
      section = out.upcoming;
      return;
    }
    if (line.startsWith("## ")) {
      const m = RELEASE.exec(line);
      if (!m || Number.isNaN(Date.parse(m[2]!))) fail(n, "a release heading is “## X.Y.Z — YYYY-MM-DD”");
      const [, version, date] = m!;
      const prev = out.releases.at(-1);
      if (prev && compareVersions(prev.version, version!) <= 0)
        fail(n, `${version} must be older than ${prev.version}`);
      const release = { version: version!, date: date!, items: [] };
      out.releases.push(release);
      section = release.items;
      return;
    }
    if (line.startsWith("- ") && section) {
      section.push(line.slice(2).trim());
      return;
    }
    fail(n, "expected a “## ” heading or a “- ” line under one");
  });
  for (const r of out.releases) if (r.items.length === 0) throw new Error(`CHANGELOG.md: ${r.version} has no lines`);
  return out;
}

/** Semver X.Y.Z only: negative, zero or positive like a sort comparator. */
export function compareVersions(a: string, b: string): number {
  const pa = SEMVER.exec(a);
  const pb = SEMVER.exec(b);
  if (!pa || !pb) throw new Error(`Not a version: ${pa ? b : a}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  return 0;
}

export const isNewer = (a: string, b: string) => compareVersions(a, b) > 0;

/**
 * The releases "What's new" shows: after the last one seen, up to the running one, newest first. Nothing on a dev
 * build, or when this app's changelog doesn't have the running version yet (an older cached app; it would
 * otherwise mark notes as seen that it can't show). Nothing seen yet (an install with history): the running one.
 */
export function releasesToShow(log: Changelog, running: string, seen: string | null): ChangelogRelease[] {
  if (!log.releases.some((r) => r.version === running)) return [];
  if (seen === null) return log.releases.filter((r) => r.version === running);
  return log.releases.filter((r) => isNewer(r.version, seen) && !isNewer(r.version, running));
}
