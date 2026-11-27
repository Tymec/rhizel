import { type AboutView, type ChangelogRelease, isNewer } from "@rhizel/shared";
import { Link } from "react-router";
import { useAbout } from "../../api/aboutQueries";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { changelog } from "../../changelog";
import { Icon } from "../../components/icons";
import { errorText } from "../../components/SaveForm";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";

const A = strings.about;

/** The newer release the optional check found, if it's switched on and really newer than what's running. */
export function newerRelease(a: AboutView): string | null {
  if (!a.release_check || !a.latest || a.version === "dev") return null;
  return isNewer(a.latest.version, a.version) ? a.latest.version : null;
}

/** "Version 0.1.0", or "Development build". */
export const versionTitle = (a: AboutView) => (a.version === "dev" ? A.dev : A.version(a.version));

/** "0.2.0 is out · + 3 changes · a8337cd": only the parts that apply. */
export function versionSub(a: AboutView): string {
  const newer = newerRelease(a);
  return [newer && A.isOut(newer), a.commits_since > 0 && A.ahead(a.commits_since), a.commit]
    .filter(Boolean)
    .join(" · ");
}

/** The sage dot: a newer version is out. Nothing else nags. */
export const VersionDot = () => <span className="version-dot" role="img" aria-label={A.newer} />;

/** Settings › General › About: the version (opens the changelog) and the release check switch. */
export function AboutGroup() {
  const about = useAbout();
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  if (!about.data) return null;
  const a = about.data;
  return (
    <>
      <h2 className="settings-group-title">{A.title}</h2>
      <section aria-label={A.title} className="kit-card">
        <Link to="/settings/changelog" className="kit-row">
          <span className="kit-row-main">
            <span className="kit-row-title version-title">
              {versionTitle(a)}
              {newerRelease(a) && <VersionDot />}
            </span>
            {versionSub(a) && <span className="kit-row-sub">{versionSub(a)}</span>}
          </span>
          <span className="muted small">{A.changelog}</span>
          <Icon name="forward" size={18} />
        </Link>
        <div className="kit-row">
          <span className="kit-row-main">
            <span className="kit-row-title">{A.check}</span>
            <span className="kit-row-sub">{A.checkHint}</span>
          </span>
          <Switch
            label={A.check}
            on={settings.data?.release_check ?? false}
            disabled={!settings.data || save.isPending}
            onChange={(on) => save.mutate({ release_check: on }, { onError: (err) => toast.show(errorText(err)) })}
          />
        </div>
      </section>
    </>
  );
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "2026-12-09" → "9 Dec 2026" (a calendar day, no timezone to apply). */
export const releaseDate = (date: string) => DATE.format(new Date(`${date}T12:00:00Z`));

/** One release: its version, date and lines. `level` keeps the headings right where it sits. */
export function ReleaseNotes({ r, level }: { r: ChangelogRelease; level: 2 | 3 }) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <>
      <div className="release-head">
        <H className="release-version">{r.version}</H>
        <span className="muted small">{releaseDate(r.date)}</span>
      </div>
      <ul className="release-items">
        {r.items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </>
  );
}

/** Settings › General › Changelog: this build's unreleased lines (when it's ahead), then every release. */
export function Changelog() {
  const about = useAbout();
  const a = about.data;
  const on =
    a && a.version !== "dev" ? `${a.version}${a.commits_since > 0 ? ` ${A.ahead(a.commits_since)}` : ""}` : A.dev;
  const ahead = a !== undefined && (a.version === "dev" || a.commits_since > 0) && changelog.upcoming.length > 0;
  return (
    <>
      {a && <p className="muted settings-intro">{A.youAreOn(a.commit ? `${on} (${a.commit})` : on)}</p>}
      {ahead && (
        <section aria-label={A.inThisBuild} className="kit-card kit-card-pad release release-upcoming">
          <div className="release-head">
            <h2 className="release-version">{A.inThisBuild}</h2>
            <span className="muted small">{A.notReleased}</span>
          </div>
          <ul className="release-items">
            {changelog.upcoming.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      )}
      {changelog.releases.length === 0 && <p className="muted">{A.noReleases}</p>}
      {changelog.releases.map((r) => (
        <section key={r.version} aria-label={r.version} className="kit-card kit-card-pad release">
          <ReleaseNotes r={r} level={2} />
        </section>
      ))}
    </>
  );
}
