import { Link } from "react-router";
import { useBackups } from "../api/backupQueries";
import { strings } from "../strings";

/** On a Rhizel with no data yet: one plain line pointing at restoring a backup. Nothing once there's data. */
export function RestoreHint() {
  const backups = useBackups();
  if (!backups.data?.empty) return null;
  return (
    <p className="muted small">
      {strings.data.restoringHint}{" "}
      <Link to="/settings/data">{`${strings.pages.settings} › ${strings.settings.sections.data}`}</Link>
    </p>
  );
}
