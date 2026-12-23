import type { CameraFound, ServeTarget } from "@rhizel/shared";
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
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { ConnectionFields } from "./ConnectionFields";
import {
  type Connection,
  connectionOf,
  type Draft,
  draftOf,
  failureText,
  type Saved,
  useCameraTest,
} from "./connection";
import { FoundCameras } from "./FoundCameras";
import { TimelapseSwitch } from "./TimelapseSwitch";

const S = strings.cameras;

/** The test's button, picture or plain reason; the same in both dialogs. */
function Result({
  test,
  connection,
  wide,
}: {
  test: ReturnType<typeof useCameraTest>;
  connection: Connection | null;
  wide: boolean;
}) {
  const current = connection && JSON.stringify(connection) === test.key;
  if (test.pending)
    return (
      <p className="muted small" role="status">
        {S.testing}
      </p>
    );
  if (test.ok && current)
    return (
      <div className="cam-test">
        {test.src && <img src={test.src} alt={S.testAlt} />}
        <p className="muted small" role="status">
          {S.tested}
        </p>
      </div>
    );
  if (test.error && current)
    return (
      <p className="form-error" role="alert">
        {test.error}
      </p>
    );
  if (test.key && !current) return <p className="muted small">{S.testAgain}</p>;
  return wide ? <p className="muted small cam-untested">{S.testFirst}</p> : null;
}

const passed = (test: ReturnType<typeof useCameraTest>, c: Connection | null) =>
  c !== null && test.ok && JSON.stringify(c) === test.key;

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
  const [timelapse, setTimelapse] = useState(false);
  const rooms = useLocations();
  const room = roomName ?? rooms.data?.find((r) => r.id === locationId)?.name ?? "";
  const { things, ready } = useRoomThings(locationId);
  const test = useCameraTest();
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
  const good = passed(test, connection);
  const canTest = online && connection !== null && !test.pending;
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
        connection: { url: connection.url, login: connection.login, timelapse },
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
          canSave={online && good && name.trim() !== "" && !create.isPending}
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
          <Result test={test} connection={connection} wide={wide} />
          {good && (
            <>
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
              <TimelapseSwitch on={timelapse} line={S.timelapse.line} onChange={setTimelapse} />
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
  const connect = useSingleFlight(useConnectCamera(id));
  const connection = connectionOf(draft, saved);
  const good = passed(test, connection);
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
          canSave={online && good && !connect.isPending}
          onSave={() => connection && connect.mutate(connection, { onSuccess: onClose })}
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
          <Result test={test} connection={connection} wide={wide} />
          {connect.error && (
            <p className="form-error" role="alert">
              {errorText(connect.error)}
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
