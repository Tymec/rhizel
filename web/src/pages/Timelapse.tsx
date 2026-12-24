import {
  type CameraSeen,
  type EquipmentView,
  TIMELAPSE_MODES,
  type TimelapseMode,
  type TimelapsePicture,
  type TimelapseSummary,
} from "@rhizel/shared";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { useCameraDetail, useSaveStill, useTimelapse, useTimelapsePictures } from "../api/cameraQueries";
import { useEquipmentDetail } from "../api/envQueries";
import { useSingleFlight } from "../api/singleFlight";
import { SavePictureSheet, useSavedToast } from "../components/cameras/SaveSheet";
import { useFlipbook } from "../components/cameras/useFlipbook";
import { usePageVisible } from "../components/cameras/useOnScreen";
import { Card, Segmented, TopBar } from "../components/kit";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { useOnline } from "../offline/online";
import { strings } from "../strings";

const C = strings.cameras;
const S = C.timelapse;

/** The picture nearest to a moment; with none chosen, the newest. */
function indexOf(list: TimelapsePicture[], at: string | null): number {
  if (at === null) return list.length - 1;
  const t = Date.parse(at);
  let best = 0;
  for (let i = 1; i < list.length; i++)
    if (Math.abs(Date.parse(list[i]!.hour_at) - t) < Math.abs(Date.parse(list[best]!.hour_at) - t)) best = i;
  return best;
}

/** A camera's timelapse: its stored pictures as a flip-book. */
export function Timelapse() {
  const { id = "" } = useParams();
  const equipment = useEquipmentDetail(id);
  const online = useOnline();
  const summary = useTimelapse(id);
  const detail = useCameraDetail(id);
  const e = equipment.data;
  const error = equipment.error ?? summary.error;
  return (
    <section className="page page-narrow stack">
      <TopBar backTo={`/equipment/${id}`} backLabel={e?.name ?? C.one} title={S.title} />
      {e && summary.data ? (
        <Pictures key={id} camera={e} summary={summary.data} sees={detail.data?.sees ?? []} />
      ) : (
        <>
          <header className="page-head">
            <div className="page-head-main">
              <h1>{S.title}</h1>
            </div>
          </header>
          {!online ? (
            <Offline />
          ) : error ? (
            <Failed
              text={loadErrorText(error)}
              onRetry={() => {
                void equipment.refetch();
                void summary.refetch();
              }}
            />
          ) : (
            <Skeleton kind="rows" rows={3} />
          )}
        </>
      )}
    </section>
  );
}

function Offline() {
  return (
    <p className="muted" role="status">
      <b>{C.offline}</b>. {S.offlineSub}
    </p>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="stack-tight">
      <p className="form-error" role="alert">
        {text}
      </p>
      <button type="button" className="button-soft" onClick={onRetry}>
        {S.retry}
      </button>
    </div>
  );
}

function Pictures({ camera, summary, sees }: { camera: EquipmentView; summary: TimelapseSummary; sees: CameraSeen[] }) {
  const online = useOnline();
  const visible = usePageVisible();
  const [mode, setMode] = useState<TimelapseMode>("day");
  /** The moment on screen; null follows the newest. */
  const [at, setAt] = useState<string | null>(null);
  const pictures = useTimelapsePictures(camera.id, mode, summary.count > 0);
  const { hasNextPage, isFetching, isFetchNextPageError, isPlaceholderData, fetchNextPage } = pictures;
  // The rest of the list comes in behind the first picture.
  useEffect(() => {
    if (online && hasNextPage && !isFetching && !isFetchNextPageError && !isPlaceholderData) void fetchNextPage();
  }, [online, hasNextPage, isFetching, isFetchNextPageError, isPlaceholderData, fetchNextPage]);
  const loaded = useMemo(() => pictures.data?.pages.flatMap((p) => p.pictures) ?? [], [pictures.data]);
  const more = Boolean(hasNextPage) && !isFetchNextPageError;
  // The list comes oldest first: until it reaches the moment on screen, the one before it stays up.
  const reached = loaded.at(-1)?.hour_at;
  const waiting = more && (at === null || reached === undefined || Date.parse(at) > Date.parse(reached));
  const before = useRef<TimelapsePicture[]>([]);
  useEffect(() => {
    if (!waiting) before.current = loaded;
  }, [waiting, loaded]);
  const list = waiting ? before.current : loaded;
  const index = indexOf(list, at);
  const shown = list[index];
  const { playing, setPlaying } = useFlipbook(list, index, more, (p) => setAt(p.hour_at));
  useEffect(() => {
    if (!visible || !online) setPlaying(false);
  }, [visible, online, setPlaying]);
  /** The picture being saved, frozen at the tap. */
  const [saving, setSaving] = useState<TimelapsePicture | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const failed = shown !== undefined && broken === shown.url;

  const play = () => {
    if (playing) return setPlaying(false);
    // At the end, Play starts over.
    if (index === list.length - 1) setAt(list[0]!.hour_at);
    setPlaying(true);
  };

  const head = (
    <header className="page-head">
      <div className="page-head-main">
        <h1>{S.title}</h1>
        <p className="muted tabular">
          {summary.count > 0 && summary.first_at && summary.last_at
            ? S.sub(camera.name, summary.first_at, summary.last_at, summary.count)
            : camera.name}
        </p>
      </div>
    </header>
  );
  const hours = (
    <p className="muted small">
      {S.hours(summary.lights)}
      {summary.lights.length > 0 && ` ${S.noLightToo}`}
    </p>
  );

  let body: ReactNode;
  if (summary.count === 0)
    body = (
      <>
        <Card>
          <div className="cam-card-pad">
            <b>{S.empty}</b>
            <p className="muted small">
              {summary.next_at
                ? S.first(summary.next_at)
                : summary.stopped
                  ? S.full[summary.stopped.reason]
                  : !summary.on && camera.status === "active"
                    ? S.off
                    : S.noneComing}
            </p>
          </div>
        </Card>
        {hours}
      </>
    );
  else if (!shown)
    body = !online ? (
      <Offline />
    ) : pictures.error ? (
      <Failed text={loadErrorText(pictures.error)} onRetry={() => void pictures.refetch()} />
    ) : (
      <Skeleton kind="rows" rows={3} />
    );
  else
    body = (
      <>
        {!online && <Offline />}
        <Card className="cam-card">
          <div className="cam-frame">
            {failed ? (
              <div className="cam-state">
                <b role="alert">{S.broken}</b>
                <button
                  type="button"
                  className="button-soft"
                  onClick={() => {
                    setBroken(null);
                    void pictures.refetch();
                  }}
                >
                  {S.retry}
                </button>
              </div>
            ) : (
              <img src={shown.url} alt={S.alt(camera.name, shown.taken_at)} onError={() => setBroken(shown.url)} />
            )}
            <span className="cam-tag tabular">{S.time(shown.taken_at)}</span>
          </div>
          <div className="cam-tl-scrub">
            <input
              type="range"
              min={0}
              max={list.length - 1}
              step={1}
              value={index}
              aria-label={S.slider}
              aria-valuetext={S.time(shown.taken_at)}
              onChange={(ev) => {
                setPlaying(false);
                setAt(list[Number(ev.target.value)]!.hour_at);
              }}
            />
            <div className="cam-tl-ends muted small tabular">
              <span>{S.end(list[0]!.taken_at)}</span>
              <span>{S.end(list.at(-1)!.taken_at)}</span>
            </div>
          </div>
        </Card>
        {isFetchNextPageError && <Failed text={S.partial} onRetry={() => void fetchNextPage()} />}
        <div className="cam-tl-actions">
          <button type="button" className="button-main" disabled={!online || waiting || list.length < 2} onClick={play}>
            {playing ? S.pause : S.play}
          </button>
          {sees.length > 0 && (
            <button
              type="button"
              className="button-soft"
              disabled={!online || waiting || failed}
              onClick={() => {
                setPlaying(false);
                setAt(shown.hour_at);
                setSaving(shown);
              }}
            >
              {C.savePicture}
            </button>
          )}
        </div>
        <Segmented
          label={S.modes}
          value={mode}
          options={TIMELAPSE_MODES.map((m) => ({ value: m, label: S[m] }))}
          onChange={(m) => {
            setPlaying(false);
            // The moment on screen is what the other list is searched for; the newest stays the newest.
            if (index !== list.length - 1) setAt(shown.hour_at);
            setMode(m);
          }}
        />
        {hours}
      </>
    );

  return (
    <>
      {head}
      {body}
      {saving && <SaveStill camera={camera} sees={sees} picture={saving} onClose={() => setSaving(null)} />}
    </>
  );
}

function SaveStill({
  camera,
  sees,
  picture,
  onClose,
}: {
  camera: EquipmentView;
  sees: CameraSeen[];
  picture: TimelapsePicture;
  onClose: () => void;
}) {
  const save = useSingleFlight(useSaveStill(camera.id));
  const saved = useSavedToast();
  return (
    <SavePictureSheet
      name={camera.name}
      sub={`${camera.name} · ${S.time(picture.taken_at)}`}
      src={picture.url}
      sees={sees}
      saving={save.isPending}
      onClose={onClose}
      onSave={(to, caption) =>
        save.mutate(
          { picture: picture.id, target: { type: to.type, id: to.id }, ...(caption ? { caption } : {}) },
          {
            onSuccess: (photo) => {
              onClose();
              saved(photo);
            },
          },
        )
      }
    >
      {save.error && (
        <p className="form-error" role="alert">
          {errorText(save.error)}
        </p>
      )}
    </SavePictureSheet>
  );
}
