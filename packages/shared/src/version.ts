/** What this build is (design: versioning §Version in the image). `version` is "dev" without a release tag. */
export type BuildInfo = { version: string; commit: string | null; commits_since: number };

const DESCRIBED = /^v(\d+\.\d+\.\d+)-(\d+)-g([0-9a-f]+)(?:-dirty)?$/;

/** Reads `git describe --tags --long --always` (and the short commit, which wins when given). */
export function parseDescribe(describe: string | undefined, commit: string | undefined): BuildInfo {
  const d = describe?.trim() ?? "";
  const c = commit?.trim() || null;
  const m = DESCRIBED.exec(d);
  if (m) return { version: m[1]!, commit: c ?? m[3]!, commits_since: Number(m[2]) };
  const bare = /^([0-9a-f]{4,40})(?:-dirty)?$/.exec(d);
  return { version: "dev", commit: c ?? bare?.[1] ?? null, commits_since: 0 };
}

/** The newest release the optional check found (setting `latest_release`). */
export type LatestRelease = { version: string; url: string; checked_at: string };

/** GET /api/about: the build, what the grower has seen, and the release check. */
export type AboutView = BuildInfo & {
  seen_version: string | null;
  latest: LatestRelease | null;
  release_check: boolean;
};
