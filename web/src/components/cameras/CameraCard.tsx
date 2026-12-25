import type { CameraSave, EquipmentView } from "@rhizel/shared";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useCameraDetail, useCameraLive, useFrame, useTryNow } from "../../api/cameraQueries";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card } from "../kit";
import { errorText } from "../SaveForm";
import { FullView } from "./FullView";
import { LivePicture } from "./LivePicture";
import { type Held, SaveSheet, useToSave } from "./SaveSheet";
import { type LiveVideo, showsVideo, useLiveVideo } from "./useLiveVideo";
import { useOnScreen, usePageVisible } from "./useOnScreen";

const S = strings.cameras;

export type Target = CameraSave["target"];

/** "Seed shelf · sees 2 things", or "Sees 2 things" when it stands in no area. */
const seesLine = (camera: EquipmentView, names: string[]) => {
  const areas = camera.reaches.areas.map((a) => a.name).join(", ");
  const sees = S.sees(names, names.length);
  return areas ? [areas, sees].filter(Boolean).join(" · ") : sees.charAt(0).toUpperCase() + sees.slice(1);
};

/** Under the picture of a camera with live video: what plays, why it doesn't, or how often there is a picture. */
function LiveFoot({ video, pace, pictures }: { video: LiveVideo; pace: string | null; pictures: boolean }) {
  const failed = video.failed && (
    <>
      <b>{video.reason ? `${video.reason}.` : S.noLive}</b>
      {pictures && ` ${S.stillWorks}`}
    </>
  );
  const text = video.on ? S.livePlaying : failed || pace;
  return (
    text && (
      <p className="muted small cam-foot" role="status">
        {text}
      </p>
    )
  );
}

/**
 * One camera's picture: asked again at its own pace (its "Show pictures" option) only while on screen, the page is shown and there's a connection.
 */
export function CameraCard({
  camera,
  heading,
  target,
  room = false,
  bare = false,
  held = false,
}: {
  camera: EquipmentView;
  /** Its own section heading; left out where a list of cameras has one. */
  heading?: string;
  /** The page's thing, chosen first when saving a picture. */
  target?: Target;
  /** On the room page: the line says where it stands and what it sees. */
  room?: boolean;
  /** On the camera's own page: no name line, and live video if it has any. */
  bare?: boolean;
  /** Its connection is being changed: live video lets go, as some cameras serve only one viewer. */
  held?: boolean;
}) {
  const id = camera.id;
  const detail = useCameraDetail(id, camera.camera !== null);
  const online = useOnline();
  const visible = usePageVisible();
  const [ref, onScreen] = useOnScreen();
  const [full, setFull] = useState(false);
  const navigate = useNavigate();
  const connected = camera.camera !== null;
  const everyS = detail.data?.show_every_s ?? camera.camera?.show_every_s ?? 5;
  const canSave = detail.data?.save_pictures ?? camera.camera?.save_pictures ?? false;
  const liveUrl = (bare && detail.data?.live_url) || null;
  const video = useLiveVideo(id, liveUrl, held);
  const [saving, setSaving] = useState<Held | null>(null);
  // The full view and the save sheet cover the card: the card then waits. Live video takes its place.
  const live = useCameraLive(id, connected && onScreen && visible && online && !full && !saving && !video.on, everyS);
  const tryNow = useTryNow(id);
  const frame = live.data?.frame ?? null;
  const picture = useFrame(id, frame);
  const toSave = useToSave(id, video.on, picture.frame, setSaving);
  const showVideo = showsVideo(video, live, picture);
  const state = live.data?.state ?? camera.camera?.state ?? "waiting";
  const lastAt = picture.frame?.at ?? camera.camera?.last_picture_at;
  const sees = detail.data?.sees ?? [];
  // Rhizel itself didn't give an answer about the camera: what was last known of it may no longer hold.
  const dim = !online || (!showVideo && state !== "ok") || (!video.on && live.isError);

  let problem: { title: string; sub?: string; action?: "try" | "login" } | null = null;
  if (!connected) problem = { title: S.noAddress };
  else if (!online) problem = { title: S.offline, sub: S.offlineSub };
  else if (showVideo && (video.on || !live.isError)) problem = null;
  else if (state === "login_refused") problem = { title: S.refused, sub: S.refusedSub, action: "login" };
  else if (state === "login_missing") problem = { title: S.missing, sub: S.missingSub, action: "login" };
  else if (state === "unreachable" || state === "not_a_picture")
    problem = {
      title: state === "unreachable" ? S.cantReach(camera.name) : S.notPicture(camera.name),
      sub: [
        lastAt && S.lastPicture(lastAt),
        state === "unreachable" ? S.pluggedIn : live.data?.message && `${live.data.message}.`,
        S.retrying,
      ]
        .filter(Boolean)
        .join(" "),
      // Without a login, trying again can't help.
      action: live.data?.error === "login_needed" ? "login" : "try",
    };
  else if (live.isError) problem = { title: S.failed, sub: S.retryingSoon };
  else if (state === "waiting" || !picture.src) problem = { title: S.waiting, sub: S.waitingSub };

  const save = canSave && sees.length > 0 && (video.on || picture.frame) && (
    <button type="button" className="link-button cam-save" disabled={!toSave.ready} onClick={toSave.tap}>
      {S.savePicture}
    </button>
  );
  // How often it is asked only holds while pictures come; any problem is told on the picture itself.
  const line = room
    ? seesLine(
        camera,
        sees.map((s) => s.name),
      )
    : problem
      ? null
      : picture.frame?.current
        ? S.every(everyS)
        : S.checked(everyS);
  return (
    <section className="stack-tight cam-section" aria-label={camera.name} ref={ref}>
      {heading && (
        <div className="section-h">
          <h2>{heading}</h2>
          {save}
        </div>
      )}
      <Card className="cam-card">
        <div className={dim ? "cam-frame cam-dim" : "cam-frame"}>
          {(showVideo || picture.src) && (
            <>
              {showVideo ? (
                <LivePicture screen={video.screen} alt={S.pictureAlt(camera.name)} />
              ) : (
                <img src={picture.src} alt={S.pictureAlt(camera.name)} />
              )}
              {!problem && (
                <>
                  <button
                    type="button"
                    className="cam-open"
                    aria-label={S.open(camera.name)}
                    onClick={() => setFull(true)}
                  />
                  {video.playing ? (
                    <span className="cam-tag cam-live">
                      <i aria-hidden="true" />
                      {S.live}
                    </span>
                  ) : video.on ? (
                    <span className="cam-tag">{S.connecting}</span>
                  ) : (
                    !showVideo && (
                      <span className="cam-tag">
                        {picture.frame && !picture.frame.current ? S.cardThen(picture.frame.at) : S.cardNow}
                      </span>
                    )
                  )}
                </>
              )}
            </>
          )}
          {problem && (
            <div className="cam-state" role="status">
              <b>{problem.title}</b>
              {problem.sub && <span>{problem.sub}</span>}
              {problem.action === "try" && (
                <button
                  type="button"
                  className="button-soft"
                  disabled={tryNow.isPending}
                  onClick={() => tryNow.mutate()}
                >
                  {S.tryNow}
                </button>
              )}
              {problem.action === "login" && (
                <button
                  type="button"
                  className="button-soft"
                  onClick={() => navigate(`/equipment/${id}`, { state: { login: true } })}
                >
                  {S.enterLogin}
                </button>
              )}
              {!connected && (
                <Link className="button-soft as-link" to={`/equipment/${id}`}>
                  {S.addAddress}
                </Link>
              )}
            </div>
          )}
        </div>
        {(tryNow.error || toSave.error) && (
          <p className="form-error cam-pad" role="alert">
            {tryNow.error ? errorText(tryNow.error) : toSave.error}
          </p>
        )}
        {liveUrl && <LiveFoot video={video} pace={line} pictures={!problem} />}
        {!bare && (
          <div className="cam-line">
            <Link to={`/equipment/${id}`} className="cam-line-main">
              <span>
                <b>{camera.name}</b>
                {line && <small className="muted">{line}</small>}
              </span>
              <Icon name="forward" size={16} className="kit-row-chevron" />
            </Link>
            {/* A room's cards have no Save here: the full view has it. */}
            {!heading && !room && save}
          </div>
        )}
      </Card>
      {liveUrl && (
        <button
          type="button"
          className="button-outline cam-watch"
          disabled={!online && !video.on}
          onClick={video.on ? video.stop : video.start}
        >
          {video.on ? S.stopLive : video.failed ? strings.actions.tryAgain : S.watchLive}
        </button>
      )}
      <FullView open={full} camera={camera} sees={sees} target={target} video={video} onClose={() => setFull(false)} />
      {saving && (
        <SaveSheet camera={camera} sees={sees} target={target} frame={saving} onClose={() => setSaving(null)} />
      )}
    </section>
  );
}
