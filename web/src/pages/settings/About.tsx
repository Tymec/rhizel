import { type AboutView, type ChangelogRelease, isNewer } from "@rhizel/shared";
import { Link } from "react-router";
import { useAbout } from "../../api/aboutQueries";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { useShowWelcome, useWelcome } from "../../api/startQueries";
import { changelog } from "../../changelog";
import { Icon } from "../../components/icons";
import { errorText } from "../../components/SaveForm";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";

const A = strings.about;
const W = strings.welcome;

/** The newer release the optional check found, if it's switched on and really newer than what's running. */
export function newerRelease(a: AboutView): string | null {
  if (!a.release_check || !a.latest || a.version === "dev") return null;
  return isNewer(a.latest.version, a.version) ? a.latest.version : null;
}

/**
 * The running build: "0.4.1" at a release, "0.4.1+4ca85c3" when it's commits past it (semver build metadata),
 * or null for a development build.
 */
export function buildVersion(a: AboutView): string | null {
  if (a.version === "dev") return null;
  return a.commits_since > 0 && a.commit ? `${a.version}+${a.commit}` : a.version;
}

/** "Version 0.4.1+4ca85c3", or "Development build". */
const versionTitle = (a: AboutView) => {
  const v = buildVersion(a);
  return v ? A.version(v) : A.dev;
};

/** "0.5.0 is out · 3 changes since 0.4.1", or the commit at a release: only the parts that apply. */
function versionSub(a: AboutView): string {
  const newer = newerRelease(a);
  const ahead = a.version !== "dev" && a.commits_since > 0;
  return [newer && A.isOut(newer), ahead ? A.ahead(a.commits_since, a.version) : a.commit].filter(Boolean).join(" · ");
}

/** The sage dot: a newer version is out. Nothing else nags. */
export const VersionDot = () => <span className="version-dot" role="img" aria-label={A.newer} />;

/** Settings › About: the version (opens the changelog) and the release check switch. */
export function AboutGroup() {
  const about = useAbout();
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const welcome = useWelcome();
  const showGuide = useShowWelcome();
  const online = useOnline();
  const w = welcome.data;
  // Only while it is hidden and not finished: a finished guide would close again at once.
  const canShowGuide = !!w && !w.show && !(w.first_plant && w.care_logged && w.reminders_on);
  if (!about.data) return null;
  const a = about.data;
  return (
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
      {canShowGuide && (
        <div className="kit-row">
          <span className="kit-row-main">
            <span className="kit-row-title">{W.title}</span>
            <span className="kit-row-sub">{W.showAgainHint}</span>
          </span>
          <button
            type="button"
            className="link-button"
            disabled={!online || showGuide.isPending}
            onClick={() => showGuide.mutate(undefined, { onError: (err) => toast.show(errorText(err)) })}
          >
            {W.showAgain}
          </button>
        </div>
      )}
    </section>
  );
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "2026-12-09" → "9 Dec 2026" (a calendar day, no timezone to apply). */
const releaseDate = (date: string) => DATE.format(new Date(`${date}T12:00:00Z`));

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
  const v = a && buildVersion(a);
  // Past a release the commit is in the version already; at a release or in a development build it follows.
  const name = v ?? A.dev;
  const on = a?.commit && !v?.includes("+") ? `${name} (${a.commit})` : name;
  const ahead = a !== undefined && (a.version === "dev" || a.commits_since > 0) && changelog.upcoming.length > 0;
  // The unreleased card is headed by this build's version; a development build has none.
  const head = v ?? A.inThisBuild;
  return (
    <>
      {a && <p className="muted settings-intro">{A.youAreOn(on)}</p>}
      {ahead && (
        <section aria-label={head} className="kit-card kit-card-pad release release-upcoming">
          <div className="release-head">
            <h2 className="release-version">{head}</h2>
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
