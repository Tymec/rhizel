import {
  CAMERA_STORAGE_LIMITS,
  type CameraDetail,
  estimateTimelapse,
  KEEP_DAYS_LIMITS,
  SETTINGS_DEFAULTS,
  SHOW_EVERY_LIMITS,
  TIMELAPSE_EVERY_LIMITS,
  type TimelapseSummary,
} from "@rhizel/shared";
import { useState } from "react";
import { useCameraStorage, useSetCameraOptions, useTimelapse } from "../../api/cameraQueries";
import { useSettings } from "../../api/careQueries";
import { useSingleFlight } from "../../api/singleFlight";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { sizeText } from "../bytes";
import { Badge, Card, Row } from "../kit";
import { errorText, loadErrorText } from "../SaveForm";
import { AskDelete } from "./AskDelete";
import { ChoiceField } from "./ChoiceField";
import { FreeSpaceSheet } from "./FreeSpaceSheet";
import { LinkSheet } from "./LinkSheet";
import { StorageBar } from "./StorageBar";
import { StorageNotice } from "./StorageNotice";
import { SwitchRow } from "./SwitchRow";

const S = strings.cameras.options;
const T = strings.cameras.timelapse;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Hours a day pictures are taken; a range may run past midnight, and the same time twice is all day. */
const lightHours = (hours: TimelapseSummary["hours"]) =>
  hours.reduce((all, h) => all + ((minutes(h.to) - minutes(h.from) + 1440) % 1440 || 1440), 0) / 60;

type Keeping = Pick<CameraDetail, "keep_days" | "then_daily">;
/** Whether keeping pictures like `next` deletes some there are now; also while the pictures aren't known. */
const deletes = (now: Keeping, next: Keeping, t: TimelapseSummary | undefined) =>
  (next.keep_days < now.keep_days || (now.then_daily && !next.then_daily)) &&
  (!t || (t.first_at !== null && Date.now() - Date.parse(t.first_at) > (next.keep_days * 24 - 1) * 3_600_000));

/**
 * Everything a camera shows and keeps, on its own page, with what that takes in space; and the notice when storage
 * is full. A camera that isn't in use is only read.
 */
export function OptionsCard({
  id,
  name,
  camera,
  stopped,
}: {
  id: string;
  name: string;
  camera: CameraDetail;
  stopped: boolean;
}) {
  const online = useOnline();
  const summary = useTimelapse(id);
  const storage = useCameraStorage();
  const backupKeep = useSettings().data?.backup_keep ?? SETTINGS_DEFAULTS.backup_keep;
  const set = useSingleFlight(useSetCameraOptions(id));
  const [linking, setLinking] = useState(false);
  const [freeing, setFreeing] = useState(false);
  /** How long to keep pictures, waiting for a yes because it deletes some. */
  const [asking, setAsking] = useState<Partial<Keeping> | null>(null);
  // The controls show what was asked for while it is on its way, and what is saved if it fails.
  const o = set.isPending ? { ...camera, ...set.variables } : camera;
  const t = summary.data;
  const keep = (change: Partial<Keeping>) => {
    if (deletes(camera, { ...camera, ...change }, t)) return setAsking(change);
    setAsking(null);
    set.mutate(change);
  };
  const ask = (change: Partial<Keeping>) => {
    const next = { ...camera, ...change };
    return (
      <div className="cam-opt-note">
        <AskDelete
          title={S.askKeep[next.then_daily ? "daily" : "none"](next.keep_days)}
          busy={set.isPending}
          onCancel={() => setAsking(null)}
          onDelete={() => {
            setAsking(null);
            set.mutate(change);
          }}
        >
          {S.askKeepHint}
        </AskDelete>
      </div>
    );
  };
  const s = storage.data;
  const n = t?.count ?? 0;
  const full = o.timelapse && Boolean(t?.stopped);
  const estimate =
    t &&
    estimateTimelapse({
      ...o,
      light_hours: lightHours(t.hours),
      ...(t.count > 0 ? { picture_bytes: t.bytes / t.count } : {}),
    });
  const holds = n > 0 ? S.holds(n, sizeText(t!.bytes)) : null;
  const line = full
    ? [S.stoppedLine[t!.stopped!.reason], n > 0 && sizeText(t!.bytes)].filter(Boolean).join(" · ")
    : o.timelapse
      ? [T.pace(o.timelapse_every_min), holds].filter(Boolean).join(" · ")
      : n > 0
        ? `${T.kept(n)} · ${sizeText(t!.bytes)}`
        : S.offLine;
  const when =
    t && o.timelapse ? [T.hours(t.lights), t.next_at ? T.next(t.next_at) : ""].filter(Boolean).join(" ") : "";
  const watch = (o.timelapse || n > 0) && <Row to={`/equipment/${id}/timelapse`} title={T.watch} chevron />;
  const open = camera.timelapse_link && (
    <a
      className="button-soft as-link"
      href={camera.timelapse_link}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={S.openName}
    >
      {S.open}
    </a>
  );
  if (stopped && n === 0 && !camera.timelapse_link) return null;
  return (
    <>
      {s && (o.timelapse || n > 0) && <StorageNotice storage={s} onFree={() => setFreeing(true)} />}
      <section className="stack-tight" aria-label={S.title}>
        <div className="section-h">
          <h2>{S.title}</h2>
        </div>
        <Card>
          {stopped ? (
            <div className="cam-options">
              {n > 0 && <p className="cam-card-pad">{T.unused(n)}</p>}
              {n > 0 && watch}
              {open && (
                <div className="cam-own">
                  <span className="switch-row-text">
                    <b>{S.own}</b>
                  </span>
                  {open}
                </div>
              )}
            </div>
          ) : (
            <fieldset className="cam-options" disabled={!online || set.isPending}>
              <ChoiceField
                label={S.show}
                line={S.showLine}
                value={o.show_every_s}
                choices={S.showChoices}
                custom={{ unit: S.seconds, limits: S.showLimits, ...SHOW_EVERY_LIMITS }}
                failed={set.error}
                onChange={(show_every_s) => set.mutate({ show_every_s })}
              />
              <SwitchRow
                title={S.save}
                line={S.saveLine(o.save_pictures)}
                on={o.save_pictures}
                onChange={(save_pictures) => set.mutate({ save_pictures })}
              />
              <SwitchRow
                title={S.timelapse}
                line={line}
                badge={full && <Badge tone="warn">{S.stopped}</Badge>}
                on={o.timelapse}
                onChange={(timelapse) => set.mutate({ timelapse })}
              />
              {o.timelapse && (
                <>
                  <ChoiceField
                    label={S.howOften}
                    line={S.howOftenLine}
                    value={o.timelapse_every_min}
                    choices={S.howOftenChoices}
                    custom={{ unit: S.minutes, limits: S.howOftenLimits, ...TIMELAPSE_EVERY_LIMITS }}
                    failed={set.error}
                    onChange={(timelapse_every_min) => set.mutate({ timelapse_every_min })}
                  />
                  <ChoiceField
                    label={S.keep}
                    value={o.keep_days}
                    choices={S.keepChoices}
                    custom={{ unit: S.days, limits: S.keepLimits, ...KEEP_DAYS_LIMITS }}
                    failed={set.error}
                    onChange={(keep_days) => keep({ keep_days })}
                  />
                  {asking?.keep_days !== undefined && ask(asking)}
                  <SwitchRow
                    title={S.daily}
                    line={o.then_daily ? S.dailyOn : S.dailyOff}
                    on={o.then_daily}
                    onChange={(then_daily) => keep({ then_daily })}
                  />
                  {asking?.then_daily !== undefined && ask(asking)}
                  <SwitchRow
                    title={S.backups}
                    line={
                      !o.in_backups
                        ? S.backupsOff
                        : estimate
                          ? S.backupsOn(sizeText(estimate.bytes * backupKeep), backupKeep)
                          : null
                    }
                    on={o.in_backups}
                    onChange={(in_backups) => set.mutate({ in_backups })}
                  />
                  {estimate && (
                    <div className="cam-opt-note" role="status">
                      <b>{S.estimate(sizeText(estimate.bytes), o.keep_days)}</b>
                      {estimate.bytes_a_day_after > 0 && (
                        <span className="muted small">{S.estimateAfter(sizeText(estimate.bytes_a_day_after))}</span>
                      )}
                      {when && <span className="muted small">{when}</span>}
                    </div>
                  )}
                  {s?.disk && (
                    <Row
                      title={S.server}
                      side={
                        <span className="tabular">
                          {S.disk(sizeText(s.disk.free_bytes), sizeText(s.disk.total_bytes))}
                        </span>
                      }
                    />
                  )}
                </>
              )}
              {watch}
              <div className="cam-own">
                <span className="switch-row-text">
                  <b>{S.own}</b>
                  <span className="muted small">{camera.timelapse_link ? S.ownLinked : S.ownLine}</span>
                </span>
                {open}
                <button
                  type="button"
                  className="link-button"
                  aria-label={camera.timelapse_link ? S.changeLink : undefined}
                  onClick={() => {
                    set.reset();
                    setLinking(true);
                  }}
                >
                  {camera.timelapse_link ? strings.cameras.change : S.addLink}
                </button>
              </div>
              {s && (o.timelapse || s.used_bytes > 0) && (
                <div className="cam-opt-note">
                  <StorageBar
                    title={S.allCameras}
                    used={s.used_bytes}
                    limit={Math.max(s.limit_bytes, CAMERA_STORAGE_LIMITS.min)}
                  />
                </div>
              )}
            </fieldset>
          )}
          {!online && !stopped && <p className="muted small cam-card-pad">{strings.offline.needsConnection}</p>}
          {((set.error && !linking) || summary.error) && (
            <p className="form-error cam-card-pad" role="alert">
              {set.error ? errorText(set.error) : loadErrorText(summary.error)}
            </p>
          )}
        </Card>
      </section>
      {linking && (
        <LinkSheet
          name={name}
          link={camera.timelapse_link}
          save={set}
          onClose={() => {
            set.reset();
            setLinking(false);
          }}
        />
      )}
      {freeing && <FreeSpaceSheet id={id} name={name} onClose={() => setFreeing(false)} />}
    </>
  );
}
