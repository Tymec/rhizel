import type { DeviceView, Topics } from "@rhizel/shared";
import { useEffect, useId, useRef, useState } from "react";
import { ApiRequestError } from "../../../api/client";
import {
  isSamsungInternet,
  PushBlockedError,
  PushDismissedError,
  PushPromptPendingError,
  PushWorkerError,
  pushSupported,
  rememberThisDevice,
  runsInstalled,
  subscribeThisDevice,
  thisDeviceId,
  useAddDevice,
  useDeviceTopics,
  useRemoveDevice,
  useTestDevice,
} from "../../../api/notifyQueries";
import { errorText } from "../../../components/SaveForm";
import { Sheet } from "../../../components/Sheet";
import { useToast } from "../../../components/Toast";
import { strings } from "../../../strings";
import { dayText, lastResult, receivesText } from "../notifyWords";

import { ChannelRow, GroupLabel, SERVICES_ID, statusSub, TestButton, TopicSwitches } from "./parts";

const T = strings.notify;

export function Devices({ devices, publicKey, tz }: { devices: DeviceView[]; publicKey: string; tz: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = thisDeviceId();
  const opened = devices.find((d) => d.id === openId);
  const name = (d: DeviceView) => deviceName(d, devices, mine, tz);
  return (
    <section className="stack-tight" aria-label={T.devices}>
      <GroupLabel>{T.devices}</GroupLabel>
      <div className="kit-card">
        {!devices.some((d) => d.id === mine) && <ThisDeviceRow publicKey={publicKey} />}
        {devices.map((d) => (
          <ChannelRow
            key={d.id}
            title={name(d)}
            tone={lastResult(d.status, true, tz).tone}
            line={`${receivesText(d.topics)} · ${lastResult(d.status, true, tz).line}`}
            onClick={() => setOpenId(d.id)}
          />
        ))}
      </div>
      {opened && (
        <DeviceSheet
          device={opened}
          title={name(opened)}
          isThis={opened.id === mine}
          tz={tz}
          onClose={() => setOpenId(null)}
        />
      )}
    </section>
  );
}

/** The label, plus "this device", or the day it was added when another device has the same label. */
export function deviceName(d: DeviceView, all: DeviceView[], mine: string | null, tz: string): string {
  if (d.id === mine) return `${d.label} · ${T.thisOne}`;
  if (all.some((o) => o.id !== d.id && o.label === d.label))
    return `${d.label} · ${T.added(dayText(d.created_at, tz))}`;
  return d.label;
}

function ThisDeviceRow({ publicKey }: { publicKey: string }) {
  const add = useAddDevice();
  const toast = useToast();
  const supported = pushSupported();
  const [blocked, setBlocked] = useState(() => supported && Notification.permission === "denied");
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState(false);
  const [refused, setRefused] = useState(false);
  const samsungApp = isSamsungInternet() && runsInstalled();
  if (!supported) return <ChannelRow title={T.thisDevice} tone="off" line={T.unsupported} />;
  // The Samsung app keeps Turn on even when blocked: its steps say how to allow them.
  if (blocked && !samsungApp) return <ChannelRow title={T.thisDevice} tone="bad" line={T.blocked} />;
  const turnOn = async () => {
    setBusy(true);
    setRefused(false);
    try {
      const input = await subscribeThisDevice(publicKey);
      const { id } = await add.mutateAsync(input);
      rememberThisDevice(id);
      setSteps(false);
      toast.show(T.turnedOn);
    } catch (err) {
      const stillOff =
        err instanceof PushBlockedError || err instanceof PushDismissedError || err instanceof PushPromptPendingError;
      if (steps && stillOff) setRefused(true);
      else if (err instanceof PushBlockedError) setBlocked(true);
      else if (err instanceof PushDismissedError) toast.show(T.notAllowed);
      else if (err instanceof PushPromptPendingError) toast.show(runsInstalled() ? T.promptHiddenApp : T.promptHidden);
      else if (err instanceof PushWorkerError) toast.show(T.workerNotReady);
      // The browser's own words (a DOMException from subscribe); our API errors keep their wording.
      else if (!(err instanceof ApiRequestError) && typeof (err as { message?: unknown })?.message === "string")
        toast.show(T.pushFailed((err as { message: string }).message));
      else toast.show(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  // An action aligned on the exact same text axis as the registered devices below it.
  return (
    <div className="kit-row this-device">
      <span className="kit-row-main">
        <span className="kit-row-title">{T.thisDevice}</span>
        <span className="kit-row-sub notify-sub">
          <span className="dot" aria-hidden="true" />
          <span className="ellipsis">{busy ? strings.actions.saving : T.notHereYet}</span>
        </span>
      </span>
      <button
        type="button"
        className="this-device-on"
        aria-label={T.turnOnLabel}
        disabled={busy}
        onClick={() => {
          if (!samsungApp || Notification.permission === "granted") return void turnOn();
          setRefused(false);
          setSteps(true);
        }}
      >
        {T.turnOn}
      </button>
      {steps && <AllowSteps busy={busy} refused={refused} onClose={() => setSteps(false)} onDone={turnOn} />}
    </div>
  );
}

function AllowSteps({
  busy,
  refused,
  onClose,
  onDone,
}: {
  busy: boolean;
  refused: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  return (
    <Sheet
      open
      title={T.stepsTitle}
      sub={T.stepsSub}
      onClose={onClose}
      footer={
        <div className="sheet-buttons">
          <button type="button" className="button-soft" onClick={onClose}>
            {T.notNow}
          </button>
          {/* aria-disabled, not disabled: the button keeps the focus while the phone answers. */}
          <button
            type="button"
            className="button-primary"
            aria-disabled={busy}
            onClick={() => {
              if (!busy) void onDone();
            }}
          >
            {busy ? strings.actions.saving : T.allowedThem}
          </button>
        </div>
      }
    >
      <div className="stack">
        <ol className="kit-card notify-steps">
          {T.steps.map(([before, bold, after]) => (
            <li key={bold}>
              <span>
                {before}
                <b>{bold}</b>
                {after}
              </span>
            </li>
          ))}
        </ol>
        <p className="muted small">{T.stepsWhy}</p>
        {refused && (
          <p className="danger-text small" role="alert">
            {T.stillNot}
          </p>
        )}
      </div>
    </Sheet>
  );
}

/** What this screen is, for the words of the question and its help. */
function screenKind(ua = navigator.userAgent): "phone" | "computer" | "device" {
  if (/iPhone|Android.*Mobile/.test(ua)) return "phone";
  return /iPad|Android/.test(ua) ? "device" : "computer";
}

/** "Did it show up?" after this device's own test, and what to try after a No. Takes the focus, so it is read out. */
function ShowedUp({
  answer,
  onAnswer,
  onServices,
}: {
  answer: "ask" | "no";
  onAnswer: (yes: boolean) => void;
  onServices: () => void;
}) {
  const ref = useRef<HTMLFieldSetElement>(null);
  const title = useId();
  const line = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: move the focus again when the question turns into help
  useEffect(() => ref.current?.focus(), [answer]);
  const kind = screenKind();
  if (answer === "ask")
    return (
      <fieldset ref={ref} className="kit-card showed-up" tabIndex={-1} aria-labelledby={title} aria-describedby={line}>
        <b id={title}>{T.didItShow}</b>
        <p id={line} className="muted small">
          {T.testedHere(kind)}
        </p>
        <div className="showed-up-answers">
          <button type="button" className="button-soft" onClick={() => onAnswer(false)}>
            {T.no}
          </button>
          <button type="button" className="button-soft" onClick={() => onAnswer(true)}>
            {T.yes}
          </button>
        </div>
      </fieldset>
    );
  // The system's settings only list Rhizel when it is installed; in a tab the permission is the browser's.
  const appSettings = kind !== "computer" && runsInstalled();
  const iOS = /iPhone|iPad/.test(navigator.userAgent);
  const rows = [
    appSettings
      ? { title: T.checkPhone, line: iOS ? T.checkIphoneLine : T.checkPhoneLine }
      : { title: T.checkBrowser, line: T.checkBrowserLine },
    ...(isSamsungInternet() ? [{ title: T.installChrome, line: T.installChromeLine }] : []),
  ];
  return (
    <fieldset ref={ref} className="kit-card showed-up-help" tabIndex={-1} aria-label={T.helpLabel}>
      {rows.map((r) => (
        <div key={r.title} className="kit-row">
          <span className="kit-row-main">
            <span className="kit-row-title">{r.title}</span>
            <span className="kit-row-sub">{r.line}</span>
          </span>
        </div>
      ))}
      <div className="kit-row">
        <span className="kit-row-main">
          <span className="kit-row-title">{T.useService}</span>
          <span className="kit-row-sub">{kind === "phone" ? T.useServicePhone : T.useServiceOther}</span>
        </span>
        <button type="button" className="link-button" onClick={onServices}>
          {T.services}
        </button>
      </div>
    </fieldset>
  );
}

/** After the sheet has closed and given the focus back, move on to the Services section. */
function goToServices() {
  setTimeout(() => {
    const services = document.getElementById(SERVICES_ID);
    services?.scrollIntoView?.({ block: "start" });
    services?.focus({ preventScroll: true });
  });
}

function DeviceSheet({
  device,
  title,
  isThis,
  tz,
  onClose,
}: {
  device: DeviceView;
  title: string;
  isThis: boolean;
  tz: string;
  onClose: () => void;
}) {
  const setTopics = useDeviceTopics();
  const test = useTestDevice();
  const remove = useRemoveDevice();
  const toast = useToast();
  const [topics, setLocal] = useState<Topics>(device.topics);
  const [answer, setAnswer] = useState<"ask" | "no" | null>(null);
  const testRef = useRef<HTMLDivElement>(null);
  const choose = (t: Topics) => {
    const before = topics;
    setLocal(t);
    setTopics.mutate(
      { id: device.id, topics: t },
      {
        onError: (err) => {
          setLocal(before);
          toast.show(errorText(err));
        },
      },
    );
  };
  return (
    <Sheet
      open
      title={title}
      sub={statusSub(lastResult(device.status, true, tz))}
      onClose={onClose}
      footer={
        <div ref={testRef}>
          <TestButton
            busy={test.isPending}
            onSend={(topic) => {
              setAnswer(null);
              test.mutate(
                { id: device.id, ...(topic && { topic }) },
                {
                  // This screen can be asked whether it arrived; another device's can't be seen from here.
                  onSuccess: () => (isThis ? setAnswer("ask") : toast.show(T.testSent)),
                  onError: (err) => toast.show(errorText(err)),
                },
              );
            }}
          />
        </div>
      }
    >
      <div className="stack">
        {answer && (
          <ShowedUp
            answer={answer}
            onAnswer={(yes) => {
              if (!yes) return setAnswer("no");
              setAnswer(null);
              toast.show(T.youreSet);
              testRef.current?.querySelector("button")?.focus();
            }}
            onServices={() => {
              onClose();
              goToServices();
            }}
          />
        )}
        <TopicSwitches topics={topics} onChange={choose} />
        <button
          type="button"
          className="link-button danger-text sheet-remove"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(device.id, {
              onSuccess: () => {
                if (isThis) rememberThisDevice(null);
                toast.show(T.removed);
                onClose();
              },
              onError: (err) => toast.show(errorText(err)),
            })
          }
        >
          {T.removeDevice}
        </button>
      </div>
    </Sheet>
  );
}
