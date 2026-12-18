import { EXT_MESSAGES, EXT_PREFIXES_MAX, type ExtLoginView, underPrefix, validateExtPrefix } from "@rhizel/shared";
import { useEffect, useState } from "react";
import { useBlocker } from "react-router";
import { ApiRequestError } from "../../api/client";
import {
  useCreateLogin,
  useDeleteLogin,
  useExternal,
  useNewLoginPassword,
  usePatchLogin,
} from "../../api/externalQueries";
import { strings } from "../../strings";
import { Fold } from "../Fold";
import { TextField } from "../fields";
import { Icon } from "../icons";
import { errorText } from "../SaveForm";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";

const X = strings.external;
const L = X.login;

type Shown = { login: ExtLoginView; password: string };

/** Add a broker login, or open one: rename it, change its prefixes, give it a new password, delete it. */
export function LoginSheet({ login, onClose }: { login: ExtLoginView | null; onClose: () => void }) {
  const toast = useToast();
  const ext = useExternal();
  const create = useCreateLogin();
  const patch = usePatchLogin(login?.id ?? "");
  const newPw = useNewLoginPassword(login?.id ?? "");
  const remove = useDeleteLogin(login?.id ?? "");
  const [name, setName] = useState(login?.name ?? "");
  const [prefixes, setPrefixes] = useState<string[]>(login?.prefixes ?? [""]);
  const [ask, setAsk] = useState<"password" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);

  const cleaned = prefixes.map((p) => p.trim().replace(/\/#$/, "").replace(/\/+$/, ""));
  const errs = cleaned.map((p, i) =>
    p === "" ? null : (validateExtPrefix(p) ?? (cleaned.indexOf(p) !== i ? ("dup" as const) : null)),
  );
  const ok = name.trim() !== "" && cleaned.every((p) => p !== "") && errs.every((e) => e === null);
  const devices = (ext.data?.devices ?? []).filter((d) => underPrefix(d.topic, login?.prefixes ?? []));
  const heldElsewhere = login?.held_elsewhere ?? false;

  const setPrefix = (i: number, v: string) => setPrefixes((ps) => ps.map((p, j) => (j === i ? v : p)));

  if (shown) {
    return (
      <LoginMade
        made={shown}
        host={ext.data?.broker.host ?? null}
        port={ext.data?.broker.port ?? null}
        title={login ? L.newPasswordTitle : L.madeTitle}
        onClose={onClose}
      />
    );
  }

  const submit = () => {
    setError(null);
    if (!ok) return;
    if (!login) {
      create.mutate(
        { name: name.trim(), prefixes: cleaned },
        { onSuccess: (r) => setShown(r), onError: (e) => setError(errorText(e)) },
      );
      return;
    }
    patch.mutate(
      { name: name.trim(), prefixes: cleaned },
      {
        onSuccess: () => {
          toast.show(L.saved);
          onClose();
        },
        onError: (e) => setError(errorText(e)),
      },
    );
  };

  const makePassword = () =>
    newPw.mutate(
      { take_over: heldElsewhere || undefined },
      {
        onSuccess: (r) => setShown({ login: login!, password: r.password }),
        onError: (e) => {
          setAsk(null);
          setError(e instanceof ApiRequestError && e.status === 409 ? L.takeOver : errorText(e));
        },
      },
    );

  const del = () =>
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.show(L.deleted);
        onClose();
      },
      onError: (e) => setError(errorText(e)),
    });

  return (
    <Sheet
      open
      title={login ? login.name : L.addTitle}
      sub={login ? <code>{login.username}</code> : L.addSub}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button-soft" onClick={onClose}>
            {L.cancel}
          </button>
          <button
            type="button"
            className="button-main"
            disabled={!ok || create.isPending || patch.isPending}
            onClick={submit}
          >
            {login ? L.save : L.make}
          </button>
        </>
      }
    >
      <div className="stack">
        <TextField
          label={L.name}
          required
          focusFirst={!login}
          value={name}
          onChange={setName}
          maxLength={60}
          hint={login ? undefined : L.nameHint}
        />
        <div className="stack-tight">
          <span className="field-req ext-label">{L.prefix}</span>
          {prefixes.map((p, i) => (
            <div key={i} className="ext-prefix">
              <TextField
                label={L.prefixLabel(i + 1)}
                value={p}
                onChange={(v) => setPrefix(i, v)}
                unit={L.prefixSuffix}
                invalid={errs[i] !== null}
                hint={
                  errs[i] ? (errs[i] === "dup" ? "Give each prefix once" : EXT_MESSAGES.topic[errs[i]!]) : undefined
                }
              />
              {prefixes.length > 1 && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={L.removePrefix}
                  onClick={() => setPrefixes((ps) => ps.filter((_, j) => j !== i))}
                >
                  <Icon name="close" size={16} />
                </button>
              )}
            </div>
          ))}
          {prefixes.length < EXT_PREFIXES_MAX && (
            <button type="button" className="link-button ext-more" onClick={() => setPrefixes((ps) => [...ps, ""])}>
              + {L.anotherPrefix}
            </button>
          )}
          <small className="muted">{L.prefixHint}</small>
        </div>
        {login && (
          <p className="muted small">
            {devices.length > 0 ? L.usedBy(devices.map((d) => d.name).join(", ")) : L.usedByNone}
          </p>
        )}
        {login && (login.needs_password || heldElsewhere) && (
          <p className="notice-warn small">{heldElsewhere ? L.takeOver : X.page.needsPassword}</p>
        )}
        {login && ask === null && (
          <>
            <button type="button" className="kit-row" onClick={() => setAsk("password")}>
              <span className="kit-row-main">
                <span className="kit-row-title">{L.newPassword}</span>
                <span className="kit-row-sub">{L.newPasswordHint}</span>
              </span>
              <Icon name="forward" size={18} />
            </button>
            <button type="button" className="button-soft danger-text" onClick={() => setAsk("delete")}>
              {L.delete}
            </button>
          </>
        )}
        {ask === "password" && (
          <div className="notice-warn stack-tight" role="alert">
            <span>{heldElsewhere ? L.takeOver : L.newPasswordAsk}</span>
            <div className="row-actions">
              <button type="button" className="button-soft" onClick={() => setAsk(null)}>
                {L.cancel}
              </button>
              <button type="button" className="button-main" disabled={newPw.isPending} onClick={makePassword}>
                {heldElsewhere ? L.takeOverConfirm : L.newPasswordConfirm}
              </button>
            </div>
          </div>
        )}
        {ask === "delete" && (
          <div className="notice-warn stack-tight" role="alert">
            <span>{L.deleteAsk}</span>
            <div className="row-actions">
              <button type="button" className="button-soft" onClick={() => setAsk(null)}>
                {L.cancel}
              </button>
              <button type="button" className="button-danger" disabled={remove.isPending} onClick={del}>
                {L.deleteConfirm}
              </button>
            </div>
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}

/** The one time the password is shown. Closing, leaving or reloading before it was copied asks first. */
function LoginMade({
  made,
  host,
  port,
  title,
  onClose,
}: {
  made: Shown;
  host: string | null;
  port: number | null;
  title: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [warn, setWarn] = useState(false);
  const blocker = useBlocker(!copied);
  const blocked = blocker.state === "blocked";
  useEffect(() => {
    if (blocked) setWarn(true);
  }, [blocked]);
  useEffect(() => {
    if (copied) return;
    const askLeave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", askLeave);
    return () => window.removeEventListener("beforeunload", askLeave);
  }, [copied]);
  const leave = () => (blocked ? blocker.proceed() : onClose());
  const close = () => (copied ? leave() : setWarn(true));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made.password);
      setCopied(true);
      setWarn(false);
      toast.show(L.copied);
    } catch {
      toast.show(L.copyFailed);
    }
  };
  const address = host ? `${host}${port ? `:${port}` : ""}` : L.brokerUnknown;
  const first = made.login.prefixes[0] ?? "";
  return (
    <Sheet
      open
      title={made.login.name}
      sub={title}
      onClose={close}
      closeLabel={strings.actions.close}
      footer={
        <>
          {warn && (
            <button type="button" className="button-soft" onClick={leave}>
              {L.closeAnyway}
            </button>
          )}
          <button type="button" className="button-main" onClick={close}>
            {L.done}
          </button>
        </>
      }
    >
      <div className="stack">
        <dl className="ext-facts">
          <dt>{L.broker}</dt>
          <dd>
            <code>{address}</code>
          </dd>
          <dt>{L.user}</dt>
          <dd>
            <code>{made.login.username}</code>
          </dd>
          <dt>{L.prefixes}</dt>
          <dd>
            {made.login.prefixes.map((p) => (
              <code key={p} className="ext-prefix-line">
                {p}/#
              </code>
            ))}
          </dd>
        </dl>
        <div className="key-field">
          <span className="muted small">{L.password}</span>
          <div className="key-box">
            <code>{made.password}</code>
            <button type="button" className="button-main" onClick={() => void copy()}>
              {L.copy}
            </button>
          </div>
        </div>
        <p className="warning">{warn ? L.notCopied : L.shownOnce}</p>
        <p className="muted small">{made.login.prefixes.length === 1 ? L.scope(first) : L.scopeMany}</p>
        <Fold label={L.setup.z2m}>
          <pre className="ext-payload">{L.setup.z2mBody(address, made.login.username)}</pre>
        </Fold>
        <Fold label={L.setup.tasmota}>
          <p className="small">{L.setup.tasmotaBody}</p>
        </Fold>
        <Fold label={L.setup.shelly}>
          <p className="small">{L.setup.shellyBody}</p>
        </Fold>
        <Fold label={L.setup.bridge}>
          <pre className="ext-payload">{L.setup.bridgeBody(address, made.login.username)}</pre>
        </Fold>
      </div>
    </Sheet>
  );
}
