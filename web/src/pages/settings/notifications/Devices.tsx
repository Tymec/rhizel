import type { DeviceView, Topics } from "@rhizel/shared";
import { useState } from "react";
import { ApiRequestError } from "../../../api/client";
import {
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

import { ChannelRow, GroupLabel, statusSub, TestButton, TopicSwitches } from "./parts";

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
  if (!supported) return <ChannelRow title={T.thisDevice} tone="off" line={T.unsupported} />;
  if (blocked) return <ChannelRow title={T.thisDevice} tone="bad" line={T.blocked} />;
  const turnOn = async () => {
    setBusy(true);
    try {
      const input = await subscribeThisDevice(publicKey);
      const { id } = await add.mutateAsync(input);
      rememberThisDevice(id);
      toast.show(T.turnedOn);
    } catch (err) {
      if (err instanceof PushBlockedError) setBlocked(true);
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
        onClick={() => void turnOn()}
      >
        {T.turnOn}
      </button>
    </div>
  );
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
        <TestButton
          busy={test.isPending}
          onSend={(topic) =>
            test.mutate(
              { id: device.id, ...(topic && { topic }) },
              {
                onSuccess: () => toast.show(isThis ? T.testSentHere : T.testSent),
                onError: (err) => toast.show(errorText(err)),
              },
            )
          }
        />
      }
    >
      <div className="stack">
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
