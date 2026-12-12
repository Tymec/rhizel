import {
  addDays,
  type BackupFile,
  type BackupManifest,
  type BackupStatus,
  localClock,
  parseLocalTime,
  type RestoreReport,
  SETTINGS_DEFAULTS,
} from "@rhizel/shared";
import { useState } from "react";
import { Link } from "react-router";
import { type RestoreSource, useBackupNow, useBackups, usePreviewRestore, useRestore } from "../../api/backupQueries";
import { usePatchSettings, useSettings } from "../../api/careQueries";
import { Icon } from "../../components/icons";
import { MiniStepper } from "../../components/MiniStepper";
import { errorText, loadErrorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { Skeleton } from "../../components/Skeleton";
import { Switch } from "../../components/Switch";
import { TimeField } from "../../components/TimeField";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { Export } from "./Export";

const D = strings.data;
/** Newest files shown before "All N backups". */
const SHOWN = 3;
/** The counts the confirm sheet and the report show, in this order. */
const COUNTED = ["rooms", "systems", "plants", "seed_batches", "journal", "photos", "readings", "maintenance"];

const DAY = (tz: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz });

/** "today 03:30", "yesterday 03:30", "Mon 23 Nov 03:30", in the Settings timezone. */
function whenText(iso: string, tz: string, now = new Date()): string {
  const at = new Date(iso);
  const { date, time } = localClock(at, tz);
  const today = localClock(now, tz).date;
  if (date === today) return `today ${time}`;
  if (date === addDays(today, -1)) return `yesterday ${time}`;
  return `${DAY(tz).format(at).replace(",", "")} ${time}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "48 MB", "312 KB". */
function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The backup's time from its name (local time in the Settings timezone); its mtime changes when it's copied. */
const fileTime = (f: BackupFile, tz: string) => {
  const m = /^rhizel-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(f.name);
  return (m && parseLocalTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`, tz)?.toISOString()) || f.created_at;
};

/** Settings › Data: backups (status, schedule, the folder's files), restore on an empty Rhizel, and the export. */
export function Data() {
  const backups = useBackups();
  const tz = useSettings().data?.timezone ?? "UTC";
  const [report, setReport] = useState<RestoreReport | null>(null);
  if (report) return <Restored report={report} tz={tz} />;
  if (!backups.data)
    return backups.isError ? (
      <p className="form-error" role="alert">
        {loadErrorText(backups.error)}
      </p>
    ) : (
      <Skeleton kind="rows" rows={4} />
    );
  const b = backups.data;
  return (
    <>
      {b.empty && <RestoreCard status={b} tz={tz} onRestored={setReport} />}
      <h2 className="settings-group-title">{D.backingUp}</h2>
      <BackupsCard status={b} tz={tz} />
      {!b.empty && b.files.length > 0 && (
        <>
          <h2 className="settings-group-title">{D.savedBackups}</h2>
          <FileList files={b.files} tz={tz} />
        </>
      )}
      {!b.empty && <small className="muted small">{D.onlyEmpty}</small>}
      <h2 className="settings-group-title">{D.export}</h2>
      <Export />
    </>
  );
}

// ── Backups ─────────────────────────────────────────────────────────────

function StatusRow({ status, tz }: { status: BackupStatus; tz: string }) {
  const last = status.last;
  const tone = status.running ? "running" : !last ? "none" : last.ok ? "ok" : "failed";
  const title = status.running ? D.running : !last ? D.none : last.ok ? D.lastOk(whenText(last.at, tz)) : D.lastFailed;
  const sub = last && !status.running ? (last.ok ? (last.bytes ? sizeText(last.bytes) : null) : last.error) : null;
  return (
    <div className="kit-row backup-status">
      <span className={`backup-dot backup-dot-${tone}`} aria-hidden="true" />
      <span className="kit-row-main">
        <span className="kit-row-title">{title}</span>
        {sub && <span className="kit-row-sub">{sub}</span>}
      </span>
      <BackupActions />
    </div>
  );
}

function BackupsCard({ status, tz }: { status: BackupStatus; tz: string }) {
  const settings = useSettings();
  const save = usePatchSettings();
  const toast = useToast();
  const s = settings.data;
  const patch = (p: Parameters<typeof save.mutate>[0]) =>
    save.mutate(p, { onError: (err) => toast.show(errorText(err)) });
  const time = s ? s.backup_time : status.time;
  const keep = s?.backup_keep ?? status.keep;
  return (
    <section aria-label={D.backups} className="kit-card backups-card">
      <StatusRow status={status} tz={tz} />
      <div className="notify-line notify-line-compact">
        <div className="notify-line-head">
          <b className="notify-line-label">{D.dailyAt}</b>
          <Switch
            label={D.daily}
            on={time !== null}
            disabled={!s}
            onChange={(on) => patch({ backup_time: on ? SETTINGS_DEFAULTS.backup_time : null })}
          />
        </div>
        {time !== null && (
          <div className="notify-line-ctrl">
            <TimeField label={D.dailyAt} value={time} onSave={(v) => patch({ backup_time: v })} />
          </div>
        )}
      </div>
      <div className="notify-line notify-line-compact">
        <div className="notify-line-head">
          <b className="notify-line-label">{D.keep}</b>
        </div>
        <div className="notify-line-ctrl">
          <MiniStepper
            label={D.keep}
            value={keep}
            min={1}
            max={90}
            format={D.keepN}
            disabled={!s}
            onChange={(v) => patch({ backup_keep: v })}
          />
        </div>
      </div>
      <div className="kit-row">
        <span className="kit-row-main">
          <span className="kit-row-title">{D.folder}</span>
          <button
            type="button"
            className="backup-folder"
            title={D.copyFolder}
            onClick={() =>
              void (navigator.clipboard ? navigator.clipboard.writeText(status.dir) : Promise.reject())
                .then(() => toast.show(D.folderCopied))
                .catch(() => toast.show(D.copyFailed))
            }
          >
            <code>{status.dir}</code>
            <Icon name="copy" size={14} />
          </button>
          <span className="kit-row-sub">{D.folderHint}</span>
        </span>
      </div>
    </section>
  );
}

function BackupActions() {
  const now = useBackupNow();
  const toast = useToast();
  return (
    <div className="backup-actions">
      <button
        type="button"
        className="button-soft"
        disabled={now.isPending}
        onClick={() =>
          now.mutate(undefined, {
            onSuccess: (r) => !r.ok && r.error && toast.show(r.error),
            onError: (err) => toast.show(errorText(err)),
          })
        }
      >
        {now.isPending ? D.running : D.now}
      </button>
    </div>
  );
}

function FileList({ files, tz }: { files: BackupFile[]; tz: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? files : files.slice(0, SHOWN);
  return (
    <div className="kit-card">
      <ul aria-label={D.filesLabel} className="backup-files">
        {shown.map((f) => {
          const when = whenText(fileTime(f, tz), tz);
          return (
            <li key={f.name}>
              <a
                href={`/api/backups/${f.name}`}
                download
                aria-label={D.downloadOne(when)}
                className="kit-row export-row"
              >
                <span className="kit-row-main kit-row-title">{cap(when)}</span>
                <span className="muted small">{sizeText(f.bytes)}</span>
                <Icon name="download" size={18} />
              </a>
            </li>
          );
        })}
      </ul>
      {files.length > SHOWN && (
        <button type="button" className="kit-row as-link backup-more" onClick={() => setAll(!all)}>
          {all ? D.fewer : D.all(files.length)}
        </button>
      )}
    </div>
  );
}

// ── Restore ─────────────────────────────────────────────────────────────

function Counts({ counts }: { counts: Record<string, number> }) {
  return (
    <dl className="backup-counts">
      {COUNTED.filter((k) => counts[k] !== undefined).map((k) => (
        <div key={k}>
          <dt>{D.counts[k]}</dt>
          <dd>{counts[k]!.toLocaleString("en-GB")}</dd>
        </div>
      ))}
    </dl>
  );
}

function RestoreCard({
  status,
  tz,
  onRestored,
}: {
  status: BackupStatus;
  tz: string;
  onRestored: (r: RestoreReport) => void;
}) {
  const preview = usePreviewRestore();
  const restore = useRestore();
  const [picked, setPicked] = useState<{ manifest: BackupManifest; source: RestoreSource } | null>(null);
  const look = (from: File | { file: string }) => {
    restore.reset();
    preview.mutate(from, { onSuccess: setPicked });
  };
  return (
    <>
      <section aria-label={D.restoreTitle} className="kit-card restore-card">
        <h2 className="restore-title">{D.restoreTitle}</h2>
        <p className="muted">{D.restoreHint}</p>
        <label className="button-main restore-choose">
          {preview.isPending ? D.reading : D.choose}
          <input
            type="file"
            accept=".gz,.tar.gz,application/gzip"
            className="visually-hidden"
            disabled={preview.isPending}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) look(f);
            }}
          />
        </label>
        {preview.error && (
          <p role="alert" className="form-error">
            {errorText(preview.error)}
          </p>
        )}
      </section>
      {status.files.length > 0 && (
        <>
          <h2 className="settings-group-title">{D.fromFolder}</h2>
          <div className="kit-card">
            {status.files.map((f) => {
              const when = whenText(fileTime(f, tz), tz);
              return (
                <button
                  key={f.name}
                  type="button"
                  className="kit-row"
                  aria-label={D.restoreOne(when)}
                  disabled={preview.isPending}
                  onClick={() => look({ file: f.name })}
                >
                  <span className="kit-row-main kit-row-title">{cap(when)}</span>
                  <span className="muted small">{sizeText(f.bytes)}</span>
                  <Icon name="forward" size={18} />
                </button>
              );
            })}
          </div>
        </>
      )}
      <Sheet
        open={picked !== null}
        title={D.confirmTitle}
        sub={picked ? D.madeBy(whenText(picked.manifest.created_at, tz), picked.manifest.version) : undefined}
        onClose={() => !restore.isPending && setPicked(null)}
        footer={
          <button
            type="button"
            className="button-main"
            disabled={restore.isPending}
            onClick={() => picked && restore.mutate(picked.source, { onSuccess: onRestored })}
          >
            {D.restore}
          </button>
        }
      >
        {picked && (
          <>
            <Counts counts={picked.manifest.counts} />
            <p className="muted small">{D.confirmNote}</p>
            {restore.isPending && <p className="muted small">{D.restoring}</p>}
            {restore.error && (
              <p role="alert" className="form-error">
                {errorText(restore.error)}
              </p>
            )}
          </>
        )}
      </Sheet>
    </>
  );
}

const AGAIN_LINKS = {
  channels: "/settings/notifications",
  push: "/settings/notifications",
  heartbeat: "/settings/notifications",
  keys: "/settings/assistants",
  node_logins: "/settings/nodes",
} as const;

function Restored({ report, tz }: { report: RestoreReport; tz: string }) {
  // The backup lists missing feedback screenshots too; they aren't the grower's photos.
  const missingPhotos = report.missing_photos.filter((p) => !p.startsWith("feedback/"));
  return (
    <section aria-labelledby="restored-title" className="stack">
      <h2 id="restored-title" className="restored-title">
        {D.restored}
      </h2>
      <p className="muted">{D.restoredSub(whenText(report.from.created_at, tz))}</p>
      <div className="kit-card">
        <Counts counts={report.counts} />
      </div>
      {missingPhotos.length > 0 && (
        <div className="kit-card kit-row">
          <span className="backup-dot backup-dot-failed" aria-hidden="true" />
          <span className="kit-row-main">{D.missingPhotos(missingPhotos.length)}</span>
        </div>
      )}
      {report.set_up_again.length > 0 && (
        <>
          <h2 className="settings-group-title">{D.setUpAgain}</h2>
          <div className="kit-card">
            {report.set_up_again.map((k) => (
              <Link key={k} to={AGAIN_LINKS[k]} className="kit-row">
                <span className="kit-row-main kit-row-title">{D.again[k]}</span>
                <Icon name="forward" size={18} />
              </Link>
            ))}
          </div>
        </>
      )}
      <Link to="/" className="button-main restored-today">
        {D.today}
      </Link>
    </section>
  );
}
