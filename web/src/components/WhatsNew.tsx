import { releasesToShow } from "@rhizel/shared";
import { useState } from "react";
import { Link } from "react-router";
import { useAbout, useMarkSeen } from "../api/aboutQueries";
import { changelog } from "../changelog";
import { ReleaseNotes } from "../pages/settings/About";
import { useReloadWhenStale } from "../staleApp";
import { strings } from "../strings";
import { Sheet } from "./Sheet";

const A = strings.about;

/**
 * Once, on the first load after the version goes up: the releases since the last one seen (design: versioning).
 * However it's closed, it's seen, on every device. Never on a fresh install, a dev build, or between releases.
 * An older cached app (the server is on a release it doesn't know) reloads into the new one first.
 */
export function WhatsNew() {
  const aboutQuery = useAbout();
  const about = aboutQuery.data;
  const seen = useMarkSeen();
  const [closed, setClosed] = useState(false);
  useReloadWhenStale(changelog, aboutQuery.isFetchedAfterMount ? about?.version : undefined);
  const releases = about ? releasesToShow(changelog, about.version, about.seen_version) : [];
  if (!about || closed || releases.length === 0) return null;
  const close = () => {
    setClosed(true);
    seen.mutate();
  };
  return (
    <Sheet
      open
      title={A.whatsNew}
      sub={A.updatedTo(about.version)}
      onClose={close}
      closeLabel={strings.actions.close}
      footer={
        <>
          <Link to="/settings/changelog" className="button-soft as-link" onClick={close}>
            {A.fullChangelog}
          </Link>
          <button type="button" className="button-main" onClick={close}>
            {A.gotIt}
          </button>
        </>
      }
    >
      <div className="stack">
        {releases.map((r) => (
          <section key={r.version} aria-label={r.version} className="release">
            <ReleaseNotes r={r} level={3} />
          </section>
        ))}
      </div>
    </Sheet>
  );
}
