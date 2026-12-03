import type { KeyCreatedView, KeyView } from "@rhizel/shared";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useBlocker } from "react-router";
import { useSettings } from "../../api/careQueries";
import { useCreateKey, useKeys, useRevokeKey } from "../../api/keyQueries";
import { TextField } from "../../components/fields";
import { Icon } from "../../components/icons";
import { Segmented } from "../../components/kit";
import { errorText, loadErrorText } from "../../components/SaveForm";
import { Sheet } from "../../components/Sheet";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../components/Toast";
import { strings } from "../../strings";
import { dayText, whenText } from "./notifyWords";

const A = strings.assistants;
const UTC = "UTC";

/** The line Claude Code needs, with this server's own address. */
const mcpCommand = (token: string, origin = window.location.origin) =>
  `claude mcp add --transport http rhizel ${origin}/mcp --header "Authorization: Bearer ${token}"`;

/** The fault script (M2) with this server's address and a dev key. */
const simCommand = (token: string, origin = window.location.origin) =>
  `RHIZEL_URL=${origin} RHIZEL_KEY=${token} pnpm sim list`;

/** Settings › Assistants (MB design §6.2): keys for assistants, each shown once, revocable. */
export function Assistants() {
  const keys = useKeys();
  const tz = useSettings().data?.timezone ?? UTC;
  const [openId, setOpenId] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const opened = keys.data?.find((k) => k.id === openId && !k.revoked_at);
  return (
    <>
      <p className="muted settings-intro">{A.intro}</p>
      <div className="settings-group">
        <h2>{A.keys}</h2>
        <button type="button" className="link-button settings-add" onClick={() => setMaking(true)}>
          <Icon name="plus" size={16} />
          {A.newKey}
        </button>
      </div>
      {keys.isPending ? (
        <Skeleton kind="rows" rows={2} />
      ) : keys.isError ? (
        <p className="form-error" role="alert">
          {loadErrorText(keys.error)}
        </p>
      ) : keys.data.length === 0 ? (
        <section aria-label={A.keys} className="kit-card">
          <p className="muted notify-empty">{A.empty}</p>
        </section>
      ) : (
        <section aria-label={A.keys} className="kit-card">
          {keys.data.map((k) => (
            <KeyRow key={k.id} k={k} tz={tz} onOpen={() => setOpenId(k.id)} />
          ))}
        </section>
      )}
      <Link to="/activity?actor_type=assistant" className="settings-inline-link">
        <Icon name="history" size={16} />
        <span>{A.seeActivity}</span>
        <Icon name="forward" size={15} />
      </Link>
      {making && <NewKeySheet onClose={() => setMaking(false)} />}
      {opened && <KeySheet k={opened} tz={tz} onClose={() => setOpenId(null)} />}
    </>
  );
}

const usedText = (k: KeyView, tz: string) => (k.last_used_at ? A.used(whenText(k.last_used_at, tz)) : A.neverUsed);
const prefixText = (k: KeyView) => `rz_${k.prefix}`;

function KeyRow({ k, tz, onOpen }: { k: KeyView; tz: string; onOpen: () => void }) {
  if (k.revoked_at)
    return (
      <div className="kit-row key-row key-revoked">
        <span className="kit-row-main">
          <span className="kit-row-title ellipsis">{k.name}</span>
          <span className="kit-row-sub ellipsis">{A.revokedOn(dayText(k.revoked_at, tz))}</span>
        </span>
        <span className="badge badge-plain">{A.revokedChip}</span>
        <code className="key-prefix">{prefixText(k)}</code>
      </div>
    );
  return (
    <button type="button" className="kit-row key-row" onClick={onOpen}>
      <span className="kit-row-main">
        <span className="kit-row-title ellipsis">{k.name}</span>
        <span className="kit-row-sub ellipsis">
          {usedText(k, tz)} · {A.made(dayText(k.created_at, tz))}
        </span>
      </span>
      <code className="key-prefix">{prefixText(k)}</code>
    </button>
  );
}

function KeySheet({ k, tz, onClose }: { k: KeyView; tz: string; onClose: () => void }) {
  const revoke = useRevokeKey();
  const toast = useToast();
  const [sure, setSure] = useState(false);
  return (
    <Sheet open title={k.name} sub={`${usedText(k, tz)} · ${A.made(dayText(k.created_at, tz))}`} onClose={onClose}>
      <div className="stack">
        <code className="key-prefix">{prefixText(k)}…</code>
        <p className="muted small">{A.revokeHint}</p>
        {sure ? (
          <button
            type="button"
            className="button-danger"
            disabled={revoke.isPending}
            onClick={() =>
              revoke.mutate(k.id, {
                onSuccess: () => {
                  toast.show(A.revoked);
                  onClose();
                },
                onError: (err) => toast.show(errorText(err)),
              })
            }
          >
            {A.revokeConfirm}
          </button>
        ) : (
          <button type="button" className="link-button danger-text sheet-remove" onClick={() => setSure(true)}>
            {A.revoke}
          </button>
        )}
      </div>
    </Sheet>
  );
}

function NewKeySheet({ onClose }: { onClose: () => void }) {
  const create = useCreateKey();
  const [name, setName] = useState("");
  // The fault script's dev scope only shows in developer mode (M2).
  const devMode = useSettings().data?.developer_mode ?? false;
  const [scope, setScope] = useState<"mcp" | "dev">("mcp");
  const [made, setMade] = useState<KeyCreatedView | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim())
      create.mutate(
        { name: name.trim(), ...(scope === "dev" && { scopes: ["dev"] as ("mcp" | "dev")[] }) },
        { onSuccess: setMade },
      );
  };
  if (made) return <Reveal made={made} onClose={onClose} />;
  return (
    <Sheet
      open
      title={A.newKey}
      onClose={onClose}
      footer={
        <button type="submit" form="new-key" className="button-main" disabled={create.isPending || !name.trim()}>
          {create.isPending ? strings.actions.saving : A.make}
        </button>
      }
    >
      <form id="new-key" className="stack" onSubmit={submit}>
        <TextField label={A.name} required hint={A.nameHint} value={name} onChange={setName} />
        {devMode && (
          <Segmented
            label={strings.developer.scope}
            value={scope}
            onChange={setScope}
            options={[
              { value: "mcp", label: strings.developer.scopeMcp },
              { value: "dev", label: strings.developer.scopeDev },
            ]}
          />
        )}
        {create.isError && <p role="alert">{errorText(create.error)}</p>}
      </form>
    </Sheet>
  );
}

/** The one time the key is shown. Closing, leaving or reloading before anything was copied asks first. */
function Reveal({ made, onClose }: { made: KeyCreatedView; onClose: () => void }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [warn, setWarn] = useState(false);
  // In-app navigation (a link, Back) waits here; the warning shows and "Close anyway" lets it go on.
  const blocker = useBlocker(!copied);
  const blocked = blocker.state === "blocked";
  useEffect(() => {
    if (blocked) setWarn(true);
  }, [blocked]);
  // A reload or closing the tab: the browser's own prompt, the only one it allows.
  useEffect(() => {
    if (copied) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [copied]);
  const leave = () => (blocked ? blocker.proceed() : onClose());
  const dev = made.scopes.includes("dev");
  const command = dev ? simCommand(made.token) : mcpCommand(made.token);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setWarn(false);
      toast.show(A.copied);
    } catch {
      toast.show(A.copyFailed);
    }
  };
  const close = () => (copied ? leave() : setWarn(true));
  return (
    <Sheet
      open
      title={made.name}
      sub={A.madeNow}
      onClose={close}
      closeLabel={strings.actions.close}
      footer={
        <>
          {warn && (
            <button type="button" className="button-soft" onClick={leave}>
              {A.closeAnyway}
            </button>
          )}
          <button type="button" className="button-main" onClick={close}>
            {A.done}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="warning">{warn ? A.notCopied : A.copyNow}</p>
        <div className="key-field">
          <span className="muted small">{A.key}</span>
          <div className="key-box">
            <code>{made.token}</code>
            <button type="button" className="button-main" onClick={() => void copy(made.token)}>
              {A.copyKey}
            </button>
          </div>
        </div>
        <div className="key-field">
          <span className="muted small">{A.command}</span>
          <div className="key-box">
            <code>{command}</code>
            <button type="button" className="button-soft" onClick={() => void copy(command)}>
              {A.copyCommand}
            </button>
          </div>
          <small className="muted small">{dev ? strings.developer.simCommandHint : A.commandHint}</small>
        </div>
      </div>
    </Sheet>
  );
}
