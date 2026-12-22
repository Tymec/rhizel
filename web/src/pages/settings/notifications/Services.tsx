import { DEFAULT_TOPICS, type TargetView, type Topics } from "@rhizel/shared";
import { useState } from "react";
import { useAddTarget, usePatchTarget, useRemoveTarget, useTestTarget } from "../../../api/notifyQueries";
import { Icon } from "../../../components/icons";
import { errorText } from "../../../components/SaveForm";
import { Sheet } from "../../../components/Sheet";
import { Switch } from "../../../components/Switch";
import { useToast } from "../../../components/Toast";
import { strings } from "../../../strings";
import { lastResult, receivesText } from "../notifyWords";

import { ChannelRow, Field, GroupLabel, SERVICES_ID, statusSub, TestButton, TopicSwitches } from "./parts";

const T = strings.notify;

const APPRISE_WIKI = "https://github.com/caronc/apprise/wiki";

export function Services({ targets, available, tz }: { targets: TargetView[]; available: boolean; tz: string }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  const opened = open === "new" ? null : targets.find((t) => t.id === open);
  return (
    <section className="stack-tight" id={SERVICES_ID} tabIndex={-1} aria-label={T.services}>
      <GroupLabel
        action={
          available && (
            <button
              type="button"
              className="link-button settings-add"
              aria-label={T.addService}
              onClick={() => setOpen("new")}
            >
              <Icon name="plus" size={16} />
              {T.add}
            </button>
          )
        }
      >
        {T.services}
      </GroupLabel>
      <div className="kit-card">
        {!available && (
          <div className="kit-row notify-empty">
            <span className="kit-row-main">
              <span className="kit-row-title">{T.noApprise}</span>
              <span className="kit-row-sub">{T.noAppriseHint}</span>
            </span>
          </div>
        )}
        {available && !targets.length && <p className="notify-empty muted">{T.noServices}</p>}
        {targets.map((t) => {
          const r = lastResult(t.status, t.enabled, tz);
          return (
            <ChannelRow
              key={t.id}
              title={t.name}
              tone={r.tone}
              line={`${receivesText(t.topics)} · ${r.line}`}
              onClick={() => setOpen(t.id)}
            />
          );
        })}
      </div>
      {(open === "new" || opened) && (
        <ServiceSheet key={open} target={opened ?? null} tz={tz} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}

function ServiceSheet({ target, tz, onClose }: { target: TargetView | null; tz: string; onClose: () => void }) {
  const add = useAddTarget();
  const patch = usePatchTarget();
  const test = useTestTarget();
  const remove = useRemoveTarget();
  const toast = useToast();
  const [name, setName] = useState(target?.name ?? "");
  const [url, setUrl] = useState("");
  const [topics, setTopics] = useState<Topics>(target?.topics ?? DEFAULT_TOPICS);
  const [enabled, setEnabled] = useState(target?.enabled ?? true);
  const busy = add.isPending || patch.isPending;
  const fail = (err: unknown) => toast.show(errorText(err));
  const done = () => {
    toast.show(T.saved);
    onClose();
  };

  const save = () => {
    if (!target)
      return add.mutate({ name: name.trim(), url: url.trim(), topics, enabled }, { onSuccess: done, onError: fail });
    const changes = {
      ...(name.trim() !== target.name && { name: name.trim() }),
      ...(url.trim() && { url: url.trim() }),
      ...(topics.join() !== target.topics.join() && { topics }),
      ...(enabled !== target.enabled && { enabled }),
    };
    if (!Object.keys(changes).length) return onClose();
    patch.mutate({ id: target.id, patch: changes }, { onSuccess: done, onError: fail });
  };

  return (
    <Sheet
      open
      title={target?.name ?? T.newService}
      sub={target && statusSub(lastResult(target.status, target.enabled, tz))}
      onClose={onClose}
      footer={
        <div className={target ? "service-sheet-foot" : "sheet-buttons"}>
          {target && (
            <TestButton
              busy={test.isPending}
              onSend={(topic) =>
                test.mutate(
                  { id: target.id, ...(topic && { topic }) },
                  { onSuccess: () => toast.show(T.testSent), onError: fail },
                )
              }
            />
          )}
          <button
            type="button"
            className="button-primary"
            disabled={busy || !name.trim() || (!target && !url.trim())}
            onClick={save}
          >
            {strings.actions.save}
          </button>
        </div>
      }
    >
      <div className="stack">
        {target && (
          <div className="switch-row">
            <b className="switch-row-text">{T.onShort}</b>
            <Switch label={T.on(target.name)} on={enabled} onChange={setEnabled} autoFocus />
          </div>
        )}
        <Field label={T.name} required>
          {(id) => (
            <input id={id} value={name} maxLength={60} aria-required="true" onChange={(e) => setName(e.target.value)} />
          )}
        </Field>
        <Field
          label={T.appriseLink}
          required={!target}
          hint={
            <>
              {T.linkHint}{" "}
              <a href={APPRISE_WIKI} target="_blank" rel="noreferrer">
                {T.allServices}
              </a>
            </>
          }
        >
          {(id) => (
            <input
              id={id}
              value={url}
              autoComplete="off"
              spellCheck={false}
              placeholder={target ? T.savedReplace : "gotifys://host/token"}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </Field>
        <TopicSwitches topics={topics} onChange={setTopics} />
        {target && (
          <button
            type="button"
            className="link-button danger-text sheet-remove"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(target.id, {
                onSuccess: () => {
                  toast.show(T.removed);
                  onClose();
                },
                onError: fail,
              })
            }
          >
            {T.removeService}
          </button>
        )}
      </div>
    </Sheet>
  );
}
