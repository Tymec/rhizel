import { CAMERA_MESSAGES, type CameraFound, isRtspUrl, liveUrlProblem, type ServeTarget } from "@rhizel/shared";
import { type FormEvent, useId, useRef, useState } from "react";
import { useConnectCamera, useCreateCamera } from "../../api/cameraQueries";
import { useLocations } from "../../api/queries";
import { useSingleFlight } from "../../api/singleFlight";
import { useOnline } from "../../offline/online";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { ReachPicker } from "../gear/ReachPicker";
import { cleanServes, reachKey, unkey } from "../gear/reach";
import { useRoomThings } from "../gear/useRoomThings";
import { Sheet } from "../Sheet";
import { ConnectionFields, Field } from "./ConnectionFields";
import {
  type Connection,
  connectionOf,
  type Draft,
  draftOf,
  failureText,
  type LiveTest,
  liveEdit,
  liveTestOf,
  maySave,
  type Saved,
  type Test,
  useCameraTest,
  useLiveTest,
} from "./connection";
import { FoundCameras } from "./FoundCameras";

const S = strings.cameras;

/** On a phone what a test says can open below what is in view. */
const bringIntoView = (el: Element | null) => el?.scrollIntoView?.({ block: "nearest" });

/** A test's picture or plain reason; the same for a picture and for live video. */
function Result<T>({ test, typed, texts }: { test: Test<T>; typed: T | null; texts: Texts }) {
  const current = test.isFor(typed);
  if (test.pending)
    return (
      <p className="muted small" role="status" ref={bringIntoView}>
        {S.testing}
      </p>
    );
  if (test.passed(typed))
    return (
      <div className="cam-test">
        {test.src && (
          <img src={test.src} alt={texts.alt} onLoad={(e) => bringIntoView(e.currentTarget.parentElement)} />
        )}
        <p className="muted small" role="status">
          {texts.good}
        </p>
      </div>
    );
  if (test.error && current)
    return (
      <p className="form-error" role="alert" ref={bringIntoView}>
        {test.error}
      </p>
    );
  if (test.tried && !current) return <p className="muted small">{texts.again}</p>;
  return texts.first ? <p className="muted small cam-untested">{texts.first}</p> : null;
}
type Texts = { alt: string; good: string; again: string; first?: string };
const pictureTexts = (wide: boolean): Texts => ({
  alt: S.testAlt,
  good: S.tested,
  again: S.testAgain,
  // The phone's button says it itself.
  first: wide ? S.testFirst : undefined,
});
const LIVE_TEXTS: Texts = { alt: S.testLiveAlt, good: S.testedLive, again: S.testLiveAgain };

/** The live video address with its own test. A form of its own, so Enter in it tests the video. */
function LiveForm({
  draft,
  connection,
  test,
  online,
  onChange,
}: {
  draft: Draft;
  connection: Connection | null;
  test: Test<LiveTest>;
  online: boolean;
  onChange: (d: Draft) => void;
}) {
  const typed = liveTestOf(draft, connection);
  const rtsp = isRtspUrl(draft.live);
  const problem = draft.live.trim() && !rtsp ? liveUrlProblem(draft.live.trim()) : null;
  const canTest = online && typed !== null && !test.pending;
  return (
    <form
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (canTest) test.run(typed);
      }}
    >
      <Field
        label={S.liveAddress}
        required={false}
        inputMode="url"
        value={draft.live}
        hint={problem ?? S.liveHint}
        invalid={problem !== null}
        onChange={(live) => onChange({ ...draft, live })}
      />
      <button type="submit" className="button-outline cam-test-button" disabled={!canTest}>
        {S.testLive}
      </button>
      {rtsp ? (
        <div className="notice-warn stack-tight" role="status" ref={bringIntoView}>
          <b>{CAMERA_MESSAGES.rtspTitle}</b>
          <span className="small">{CAMERA_MESSAGES.rtspText}</span>
        </div>
      ) : (
        draft.live.trim() && <Result test={test} typed={typed} texts={LIVE_TEXTS} />
      )}
    </form>
  );
}

/** Footer: Cancel on wide screens, Test there too (the phone has it under the login), Save after a good test. */
function Actions({
  formId,
  onClose,
  canTest,
  canSave,
  onSave,
  busy,
}: {
  formId: string;
  onClose: () => void;
  canTest: boolean;
  canSave: boolean;
  onSave: () => void;
  busy: boolean;
}) {
  const wide = useWide();
  return (
    <>
      {wide && (
        <>
          <button type="button" className="button-soft" onClick={onClose}>
            {strings.actions.cancel}
          </button>
          <button type="submit" form={formId} className="button-outline" disabled={!canTest}>
            {S.test}
          </button>
        </>
      )}
      <button type="button" className="button-main" disabled={!canSave} onClick={onSave}>
        {busy ? strings.actions.saving : S.save}
      </button>
    </>
  );
}

/** Add a camera to a room: name and address, a test picture, what it looks at, Save. */
function AddForm({
  locationId,
  roomName,
  initialName,
  preServe,
  onClose,
}: {
  locationId: string;
  roomName?: string;
  initialName: string;
  preServe?: { type: ServeTarget; id: string };
  onClose: () => void;
}) {
  const wide = useWide();
  const online = useOnline();
  const formId = useId();
  const nameId = useId();
  const [name, setName] = useState(initialName);
  const [draft, setDraft] = useState<Draft>(draftOf());
  const [wholeRoom, setWholeRoom] = useState(false);
  const [serves, setServes] = useState<string[]>(preServe ? [reachKey(preServe.type, preServe.id)] : []);
  const rooms = useLocations();
  const room = roomName ?? rooms.data?.find((r) => r.id === locationId)?.name ?? "";
  const { things, ready } = useRoomThings(locationId);
  const test = useCameraTest();
  const liveTest = useLiveTest();
  const create = useSingleFlight(useCreateCamera());
  /** The camera picked from the list, if one was. */
  const [picked, setPicked] = useState<CameraFound>();
  const form = useRef<HTMLFormElement>(null);
  const pick = (c: CameraFound) => {
    setPicked(c);
    // A name the grower typed stays.
    setName((n) => (n.trim() ? n : c.name));
    setDraft({ ...draftOf(), url: c.url });
    // Its button goes away with the list: stay in the dialog, without opening a keyboard.
    form.current?.focus();
  };
  const sent = picked !== undefined && draft.url === picked.url;
  const connection = connectionOf(draft);
  const good = test.passed(connection);
  const canTest = online && connection !== null && !test.pending;
  const canSave = maySave(draft, undefined, { picture: good, live: liveTest.passed(liveTestOf(draft, connection)) });
  const run = (e: FormEvent) => {
    e.preventDefault();
    if (canTest) test.run(connection);
  };
  const save = () => {
    // A new camera has no saved login to keep.
    if (!connection || connection.login.kind === "keep") return;
    create.mutate(
      {
        location_id: locationId,
        name: name.trim(),
        power: "fixed",
        connection: { url: connection.url, login: connection.login, ...liveEdit(draft) },
        ...(wholeRoom ? { whole_room: true } : { serves: serves.map(unkey) }),
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Sheet
      open
      size="wide"
      title={S.addTitle}
      sub={sent ? S.foundSub(picked.name) : room}
      onClose={onClose}
      footer={
        <Actions
          formId={formId}
          onClose={onClose}
          canTest={canTest}
          canSave={online && canSave && name.trim() !== "" && !create.isPending}
          onSave={save}
          busy={create.isPending}
        />
      }
    >
      <div className="cam-cols">
        <form ref={form} id={formId} className="form" onSubmit={run} noValidate tabIndex={-1}>
          {!picked && <FoundCameras online={online} onPick={pick} />}
          <div className="field">
            <label htmlFor={nameId} className="field-req">
              {S.name}
            </label>
            <input
              id={nameId}
              value={name}
              required
              maxLength={80}
              placeholder={S.namePlaceholder}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <ConnectionFields draft={draft} sent={sent} onChange={setDraft} />
          {/* Kept in the form on every width, so Enter in a field tests. */}
          <button type="submit" className="button-outline cam-test-button" disabled={!canTest} hidden={wide}>
            {S.test}
          </button>
          {!online && <p className="muted small">{strings.offline.editOffline}</p>}
        </form>
        <div className="form">
          <Result test={test} typed={connection} texts={pictureTexts(wide)} />
          {good && (
            <>
              <LiveForm draft={draft} connection={connection} test={liveTest} online={online} onChange={setDraft} />
              <ReachPicker
                label={S.looksAt}
                wholeNote={S.wholeRoomNote(room)}
                roomName={room}
                things={things}
                wholeRoom={wholeRoom}
                serves={serves}
                currentNames={{}}
                fromThing={Boolean(preServe)}
                onWholeRoom={setWholeRoom}
                onServes={(next) => setServes(ready ? cleanServes({ wholeRoom, serves: next }, things) : next)}
              />
              {!wholeRoom && serves.length === 0 && <p className="muted small">{S.nothingTicked(room)}</p>}
            </>
          )}
          {create.error && (
            <p className="form-error" role="alert">
              {failureText(create.error, draft.url)}
            </p>
          )}
        </div>
      </div>
    </Sheet>
  );
}

export function CameraSheet(props: {
  open: boolean;
  locationId: string;
  roomName?: string;
  initialName?: string;
  preServe?: { type: ServeTarget; id: string };
  onClose: () => void;
}) {
  const { open, initialName = "", ...rest } = props;
  return open ? <AddForm {...rest} initialName={initialName} /> : null;
}

/** Change a camera's address or login, or set them for the first time. Saved after a good test, like a new one. */
function ConnectForm({
  id,
  name,
  saved,
  replace,
  onClose,
}: {
  id: string;
  name: string;
  saved?: Saved;
  /** Opened to type a new login. */
  replace: boolean;
  onClose: () => void;
}) {
  const wide = useWide();
  const online = useOnline();
  const formId = useId();
  const [draft, setDraft] = useState<Draft>(() => draftOf(saved, replace));
  const test = useCameraTest(id);
  const liveTest = useLiveTest(id);
  const connect = useSingleFlight(useConnectCamera(id));
  const connection = connectionOf(draft, saved);
  const canSave = maySave(draft, saved, {
    picture: test.passed(connection),
    live: liveTest.passed(liveTestOf(draft, connection)),
  });
  const canTest = online && connection !== null && !test.pending;
  return (
    <Sheet
      open
      size="wide"
      title={replace ? S.replaceTitle : S.changeTitle}
      sub={name}
      onClose={onClose}
      footer={
        <Actions
          formId={formId}
          onClose={onClose}
          canTest={canTest}
          canSave={online && canSave && !connect.isPending}
          onSave={() =>
            connection && connect.mutate({ ...connection, ...liveEdit(draft, saved) }, { onSuccess: onClose })
          }
          busy={connect.isPending}
        />
      }
    >
      <div className="cam-cols">
        <form
          id={formId}
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (canTest) test.run(connection);
          }}
        >
          <ConnectionFields draft={draft} saved={saved} onChange={setDraft} />
          <button type="submit" className="button-outline cam-test-button" disabled={!canTest} hidden={wide}>
            {S.test}
          </button>
          {!online && <p className="muted small">{strings.offline.editOffline}</p>}
        </form>
        <div className="form">
          <Result test={test} typed={connection} texts={pictureTexts(wide)} />
          <LiveForm draft={draft} connection={connection} test={liveTest} online={online} onChange={setDraft} />
          {connect.error && (
            <p className="form-error" role="alert">
              {failureText(connect.error, draft.url)}
            </p>
          )}
        </div>
      </div>
    </Sheet>
  );
}

export function ConnectSheet(props: {
  open: boolean;
  id: string;
  name: string;
  saved?: Saved;
  replace?: boolean;
  onClose: () => void;
}) {
  const { open, replace = false, ...rest } = props;
  return open ? <ConnectForm {...rest} replace={replace} /> : null;
}
