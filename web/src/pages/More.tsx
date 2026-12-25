import { useState } from "react";
import { Link, Navigate, useLocation } from "react-router";
import { useAbout } from "../api/aboutQueries";
import { useSettings } from "../api/careQueries";
import { AwaySheet } from "../components/care/AwaySheet";
import { shortDay, useAwayNow } from "../components/care/away";
import { Icon, type IconName } from "../components/icons";
import { PageTitle, TopBar } from "../components/kit";
import { PLACES, useAlertCount, useNavModel, useSafetyBadge } from "../components/navItems";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { buildVersion, newerRelease, VersionDot } from "./settings/About";

const M = strings.more;

type RowProps = { to: string; icon: IconName; title: string; sub: string; end?: React.ReactNode };

function RowBody({ icon, title, sub, end }: Omit<RowProps, "to">) {
  return (
    <>
      <span className="settings-link-icon">
        <Icon name={icon} size={20} />
      </span>
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">{title}</span>
        <span className="kit-row-sub ellipsis">{sub}</span>
      </span>
      {end}
      <Icon name="forward" size={18} />
    </>
  );
}

function MoreRow({ to, ...row }: RowProps) {
  return (
    <Link to={to} className="kit-row settings-link">
      <RowBody {...row} />
    </Link>
  );
}

/** Phone only: where Alerts, Safety, Activity, Gallery, Costs and Settings live. The sidebar is this page on a wide screen. */
export function More() {
  const wide = useWide();
  const nav = useNavModel();
  const alerts = useAlertCount();
  const badge = useSafetyBadge();
  const about = useAbout().data;
  const [away, setAway] = useState(false);
  const settings = useSettings().data;
  const awayUntil = useAwayNow() ? settings?.away?.until : undefined;
  const from = (useLocation().state as { from?: string } | null)?.from;
  // The tab More was opened from (its header button says so); Today when nobody did, e.g. after a reload.
  const tab = PLACES.find((p) => p.to === from);
  const back = tab ? { to: tab.to, label: tab.label } : { to: "/", label: strings.pages.today };
  if (wide) return <Navigate to="/" replace />;
  const listed = [...nav.risen, ...nav.more];
  const has = (to: string) => listed.some((i) => i.to === to);
  const first = [
    has("/alerts") && (
      <MoreRow
        key="alerts"
        to="/alerts"
        icon="bell"
        title={M.rows.alerts.title}
        sub={M.alertsSub(alerts)}
        end={
          alerts > 0 && (
            <span className="nav-badge" data-tone="warn" aria-hidden="true">
              {alerts}
            </span>
          )
        }
      />
    ),
    has("/safety") && (
      <MoreRow
        key="safety"
        to="/safety"
        icon="shield"
        title={M.rows.safety.title}
        sub={M.safetySub(badge)}
        end={badge !== "ok" && <span className="safety-dot" data-tone={badge} aria-hidden="true" />}
      />
    ),
  ].filter(Boolean);
  return (
    <section className="page page-narrow stack">
      <TopBar backTo={back.to} backLabel={back.label} />
      <PageTitle title={M.title} />
      {first.length > 0 && (
        <nav aria-label={`${M.rows.alerts.title}, ${M.rows.safety.title}`} className="kit-card">
          {first}
        </nav>
      )}
      <nav aria-label={M.rows.activity.title} className="kit-card">
        <MoreRow to="/activity" icon="history" title={M.rows.activity.title} sub={M.rows.activity.sub} />
        <MoreRow to="/gallery" icon="photo" title={M.rows.gallery.title} sub={M.rows.gallery.sub} />
        <MoreRow to="/guides" icon="book" title={strings.guides.title} sub={strings.guides.navSub} />
        {has("/costs") && <MoreRow to="/costs" icon="costs" title={M.rows.costs.title} sub={M.rows.costs.sub} />}
      </nav>
      <nav aria-label={M.rows.settings.title} className="kit-card">
        <button type="button" className="kit-row settings-link" onClick={() => setAway(true)}>
          <RowBody
            icon="calendar"
            title={strings.away.title}
            sub={awayUntil ? strings.away.cardTitle(shortDay(awayUntil)) : strings.away.rowSub}
          />
        </button>
        <MoreRow to="/settings" icon="settings" title={M.rows.settings.title} sub={M.rows.settings.sub} />
      </nav>
      <AwaySheet open={away} onClose={() => setAway(false)} />
      {about && (
        <p className="more-foot">
          <span>{M.versionLine(buildVersion(about) ?? strings.about.devShort)}</span>
          <Link to="/settings/changelog">
            {M.whatsNew}
            {newerRelease(about) && <VersionDot />}
          </Link>
        </p>
      )}
    </section>
  );
}
