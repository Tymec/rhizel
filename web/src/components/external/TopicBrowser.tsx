import {
  EXT_MESSAGES,
  type ExtBrowseTopicView,
  type ExtBrowseView,
  type ExtLeaf,
  type ExtLoginView,
  type ExtMessageView,
  type ExtPathSegment,
  parseExtPath,
  underPrefix,
  validateExtPrefix,
} from "@rhizel/shared";
import { useState } from "react";
import { ApiRequestError } from "../../api/client";
import { useBrowse } from "../../api/externalQueries";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { agoText } from "./externalWords";

const X = strings.external;
const B = X.browse;
const WAIT_S = 10;
const PREVIEW_VALUES = 3;

type Node = Record<string, unknown> | unknown[];

function put(node: unknown, segs: ExtPathSegment[], value: unknown): Node {
  const [s, ...rest] = segs as [ExtPathSegment, ...ExtPathSegment[]];
  const here: Node = (node as Node | undefined) ?? ("index" in s ? [] : {});
  const key = "index" in s ? s.index : s.key;
  const into = here as Record<string | number, unknown>;
  into[key] = rest.length > 0 ? put(into[key], rest, value) : value;
  return here;
}

/**
 * A message rebuilt from the values the browser heard, so a reading's preview works before the grower listens to the
 * topic itself: the same paths give the same values. Only those values (at most 30), not the whole message.
 */
export function leavesPayload(values: ExtLeaf[]): string {
  const bare = values.find((v) => v.path === "");
  if (bare) return typeof bare.value === "string" ? bare.value : JSON.stringify(bare.value);
  let root: Node | undefined;
  for (const l of values) {
    const segs = parseExtPath(l.path);
    if (segs && segs.length > 0) root = put(root, segs, l.value);
  }
  return JSON.stringify(root ?? {});
}

/** A browsed topic as the device sheet's last message: its values, with a message rebuilt from them. */
export function browsedMessage(t: ExtBrowseTopicView): ExtMessageView {
  return {
    received_at: t.last_at,
    retained: t.retained,
    size: t.size,
    text: t.values.length > 0 ? leavesPayload(t.values) : "",
    json: t.json,
    values: t.values,
  };
}

const leafText = (v: ExtLeaf["value"]) => (typeof v === "boolean" ? (v ? X.onOff.on : X.onOff.off) : String(v));

function subLine(t: ExtBrowseTopicView): string {
  if (!t.json) return [B.notJson, agoText(t.last_at)].join(" · ");
  const shown = t.values.slice(0, PREVIEW_VALUES).map((v) => `${v.path || X.device.pickAll} ${leafText(v.value)}`);
  const more = t.values.length > PREVIEW_VALUES ? [B.values(t.values.length)] : [];
  return [...shown, ...more, agoText(t.last_at)].join(" · ");
}

type Source = { kind: "login"; id: string } | { kind: "prefix" };

/** The login whose prefixes hold the topic, else the first one; a prefix of its own without logins. */
function firstSource(logins: ExtLoginView[], topic: string): Source {
  const holder = topic ? logins.find((l) => underPrefix(topic, l.prefixes)) : undefined;
  const pick = holder ?? logins[0];
  return pick ? { kind: "login", id: pick.id } : { kind: "prefix" };
}

function failText(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.status === 429) return B.busy;
    if (err.status === 503) return B.noBroker;
    if (err.status === 404) return B.loginGone;
  }
  return errorText(err);
}

/**
 * The topic browser (MQ): listens for a few seconds under one of the broker logins' prefixes, or a prefix typed in,
 * and lists the topics heard with a few of their values. A topic another device already reads shows its name and
 * can't be picked (a topic belongs to one device); picking one hands it back to the device sheet. Stores nothing.
 */
export function TopicBrowser({
  logins,
  topic,
  deviceId,
  onPick,
  onClose,
}: {
  logins: ExtLoginView[];
  topic: string;
  deviceId: string | null;
  onPick: (t: ExtBrowseTopicView) => void;
  onClose: () => void;
}) {
  const browse = useBrowse();
  const [source, setSource] = useState<Source>(() => firstSource(logins, topic));
  const [prefix, setPrefix] = useState(() => (logins.length === 0 ? (topic.split("/")[0] ?? "") : ""));
  const [result, setResult] = useState<ExtBrowseView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const typed = prefix.trim();
  const prefixError = source.kind === "prefix" && typed !== "" ? validateExtPrefix(typed) : null;
  const canListen = !browse.isPending && (source.kind === "login" || (typed !== "" && prefixError === null));

  const choose = (s: Source) => {
    setSource(s);
    setResult(null);
    setFailed(null);
  };

  const listen = () => {
    if (!canListen) return;
    setFailed(null);
    browse.mutate(
      source.kind === "login" ? { login_id: source.id, wait_s: WAIT_S } : { prefix: typed, wait_s: WAIT_S },
      {
        onSuccess: setResult,
        onError: (err) => {
          setResult(null);
          setFailed(failText(err));
        },
      },
    );
  };

  return (
    <Sheet open title={B.title} sub={B.sub} onClose={onClose}>
      <div className="stack ext-browse">
        {logins.length > 0 && (
          <div className="stack-tight">
            <b id="ext-browse-under">{B.listenUnder}</b>
            <div className="ext-browse-chips" role="group" aria-labelledby="ext-browse-under">
              {logins.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="chip-button"
                  aria-pressed={source.kind === "login" && source.id === l.id}
                  title={l.prefixes.join(", ")}
                  onClick={() => choose({ kind: "login", id: l.id })}
                >
                  {l.name}
                </button>
              ))}
              <button
                type="button"
                className="chip-button"
                aria-pressed={source.kind === "prefix"}
                onClick={() => choose({ kind: "prefix" })}
              >
                {B.otherPrefix}
              </button>
            </div>
            {source.kind === "login" && (
              <p className="muted small">
                <code>
                  {logins
                    .find((l) => l.id === source.id)
                    ?.prefixes.map((p) => `${p}/#`)
                    .join(", ")}
                </code>
              </p>
            )}
          </div>
        )}
        {source.kind === "prefix" && (
          <TextField
            label={B.prefix}
            value={prefix}
            onChange={(v) => {
              setPrefix(v);
              setResult(null);
              setFailed(null);
            }}
            invalid={prefixError !== null}
            hint={prefixError ? EXT_MESSAGES.topic[prefixError] : logins.length > 0 ? B.prefixHint : B.noLoginsHint}
          />
        )}
        <button type="button" className="button-main ext-browse-listen" disabled={!canListen} onClick={listen}>
          {browse.isPending ? B.listening : result ? B.listenAgain : B.listen}
        </button>
        <div aria-live="polite" className="stack-tight">
          {failed ? (
            <p className="form-error" role="alert">
              {failed}
            </p>
          ) : result && result.topics.length === 0 ? (
            <p className="notice-warn small">
              {B.nothing} {B.nothingHelp}
            </p>
          ) : result ? (
            <>
              <span className="muted small">{B.heard(result.topics.length)}</span>
              {result.truncated && <p className="notice-warn small">{B.truncated}</p>}
              <ul className="ext-grid" aria-label={B.topicsLabel}>
                {result.topics.map((t) => {
                  const mine = t.device_id !== null && t.device_id === deviceId;
                  const taken = t.device_id !== null && !mine;
                  return (
                    <li key={t.topic}>
                      <button
                        type="button"
                        className="ext-topic"
                        disabled={taken}
                        aria-label={taken ? `${t.topic}, ${B.readBy(t.device_name ?? "")}` : B.pickLabel(t.topic)}
                        onClick={() => onPick(t)}
                      >
                        <span className="ext-topic-main">
                          <code className="ellipsis">{t.topic}</code>
                          <span className="muted small ellipsis">{subLine(t)}</span>
                        </span>
                        {(taken || mine) && (
                          <span className="badge ext-topic-mark">
                            {mine ? B.thisDevice : B.readBy(t.device_name ?? "")}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </div>
      </div>
    </Sheet>
  );
}
