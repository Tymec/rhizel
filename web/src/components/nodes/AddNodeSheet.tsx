import { type NodeCreatedView, NodeIdSchema, type NodeListItem, type NodeView } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { ApiRequestError, apiFetch } from "../../api/client";
import { useBroker } from "../../api/nodeQueries";
import { hasBluetooth, hasSerial, openBluetooth, openSerial } from "../../nodes/connect";
import { type DeviceInfo, ImprovClient } from "../../nodes/improv";
import { strings } from "../../strings";
import { TextField } from "../fields";
import { Icon } from "../icons";
import { errorText } from "../SaveForm";
import { Sheet, SheetFooter } from "../Sheet";
import { useToast } from "../Toast";
import { AttachForm } from "./AttachForm";
import { roleWord } from "./nodeWords";
import { SetupCode } from "./SetupCode";

const N = strings.nodes;
const A = strings.nodes.add;
const SSID_KEY = "rhizel.wifi_ssid";
const WAIT_MS = 60_000;

type Step =
  | { s: "start" }
  | { s: "wifi"; info: DeviceInfo }
  | { s: "connecting"; info: DeviceInfo; ssid: string; done: number; slow: boolean; press: boolean }
  | { s: "attach"; node: NodeView }
  | { s: "codeId" }
  | { s: "code"; id: string; made: NodeCreatedView };

/** A login for the node: new, or a new password when it's already added (pairing again). */
async function makeLogin(id: string, known: boolean): Promise<NodeCreatedView> {
  if (!known) {
    try {
      return await apiFetch<NodeCreatedView>("/api/nodes", { method: "POST", json: { id } });
    } catch (err) {
      if (!(err instanceof ApiRequestError && err.status === 409)) throw err;
    }
  }
  return apiFetch<NodeCreatedView>(`/api/nodes/${id}/password`, { method: "POST" });
}

/**
 * Add a node (design §6): over Bluetooth (or USB on a computer) the app finds a node in setup mode, makes its login,
 * sends it the broker and Wi-Fi, waits for its first message and attaches it. Without either, a setup code. `node`:
 * pairing an existing node again (a new password).
 */
export function AddNodeSheet({ node, onClose }: { node?: NodeListItem; onClose: () => void }) {
  const broker = useBroker();
  const qc = useQueryClient();
  const toast = useToast();
  const wireless = hasBluetooth() || hasSerial();
  const [step, setStep] = useState<Step>(wireless ? { s: "start" } : { s: "codeId" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const client = useRef<ImprovClient | null>(null);
  // Closing the sheet stops a flow in progress (the wait for the node's first message polls).
  const closed = useRef(false);
  useEffect(
    () => () => {
      closed.current = true;
      void client.current?.close().catch(() => {});
    },
    [],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: ["nodes"] });

  const find = async (open: () => Promise<Awaited<ReturnType<typeof openBluetooth>>>) => {
    setError(null);
    setBusy(true);
    try {
      const c = new ImprovClient(await open());
      client.current = c;
      const info = await c.deviceInfo();
      if (!NodeIdSchema.safeParse(info.name).success) throw new Error(A.notRhizel);
      if (node && info.name !== node.id) throw new Error(A.otherNode(info.name));
      setStep({ s: "wifi", info });
    } catch (err) {
      // Closing the browser's picker is not an error worth showing.
      if (!(err instanceof Error && err.name === "NotFoundError")) setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const connect = async (info: DeviceInfo, ssid: string, password: string) => {
    const b = broker.data;
    if (!b?.host) return setError(A.noHost);
    localStorage.setItem(SSID_KEY, ssid);
    setError(null);
    let at: Step & { s: "connecting" } = { s: "connecting", info, ssid, done: 0, slow: false, press: false };
    const show = (patch: Partial<typeof at>) => {
      at = { ...at, ...patch };
      setStep(at);
    };
    show({});
    try {
      const made = await makeLogin(info.name, Boolean(node));
      show({ done: 1 });
      const c = client.current!;
      await c.authorize(() => show({ press: true }));
      show({ press: false });
      await c.sendBroker({ host: b.host, port: b.port, user: info.name, password: made.password, tz: b.tz });
      show({ done: 2 });
      await c.sendWifi(ssid, password);
      show({ done: 3 });
      const started = Date.now();
      while (!closed.current) {
        const view = await apiFetch<NodeView>(`/api/nodes/${info.name}`);
        // Only a message from now counts: a node added again after removing has an old last_seen_at.
        if (view.last_seen_at && Date.parse(view.last_seen_at) >= started - 5000) {
          await refresh();
          if (node) {
            toast.show(A.repairDone);
            return onClose();
          }
          return setStep({ s: "attach", node: view });
        }
        if (Date.now() - started > WAIT_MS) show({ slow: true });
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (err) {
      setError(errorText(err));
      setStep({ s: "wifi", info });
    }
  };

  const title = node ? A.newPassword : A.title;
  return (
    <Sheet open title={title} onClose={onClose}>
      <div className="stack add-node">
        {step.s === "start" && (
          <>
            <span className="step-of">{A.stepOf(1)}</span>
            <p>{A.setupMode}</p>
            <button type="button" className="link-button add-node-alt" onClick={() => setStep({ s: "codeId" })}>
              {A.useCode}
            </button>
            <SheetFooter>
              {hasSerial() && (
                <button
                  type="button"
                  className={hasBluetooth() ? "button-soft" : "button-main"}
                  disabled={busy}
                  onClick={() => find(openSerial)}
                >
                  {A.usb}
                </button>
              )}
              {hasBluetooth() && (
                <button type="button" className="button-main" disabled={busy} onClick={() => find(openBluetooth)}>
                  <Icon name="node" size={18} /> {A.find}
                </button>
              )}
            </SheetFooter>
          </>
        )}
        {step.s === "wifi" && <WifiStep info={step.info} onConnect={(s, p) => connect(step.info, s, p)} />}
        {step.s === "connecting" && <Connecting at={step} />}
        {step.s === "attach" && <AttachStep node={step.node} onDone={onClose} />}
        {step.s === "codeId" && (
          <CodeIdStep
            known={node?.id}
            onMade={(id, made) => {
              void refresh();
              setStep({ s: "code", id, made });
            }}
            onBack={wireless ? () => setStep({ s: "start" }) : undefined}
          />
        )}
        {step.s === "code" && <SetupCode id={step.id} code={step.made.setup_code} password={step.made.password} />}
        {error && <p role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}

function WifiStep({ info, onConnect }: { info: DeviceInfo; onConnect: (ssid: string, password: string) => void }) {
  const formId = useId();
  const [ssid, setSsid] = useState(() => localStorage.getItem(SSID_KEY) ?? "");
  const [password, setPassword] = useState("");
  const role = /^rz-([a-z]+)-/.exec(info.name)?.[1] ?? "";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ssid.trim()) onConnect(ssid.trim(), password);
  };
  return (
    <form id={formId} className="stack" onSubmit={submit}>
      <span className="step-of">{A.stepOf(2)}</span>
      <h3 className="add-node-title">{A.wifiTitle}</h3>
      <div className="kit-card kit-row">
        <span className="node-dot" data-live="online" aria-hidden="true" />
        <span className="kit-row-main">
          <span className="kit-row-title">{A.found(roleWord(role))}</span>
          <code className="kit-row-sub">{info.name}</code>
        </span>
      </div>
      <TextField label={A.ssid} required value={ssid} onChange={setSsid} />
      <div className="field">
        <label htmlFor="wifi-pw">{A.wifiPassword}</label>
        <input
          id="wifi-pw"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
        />
        <small className="muted">{A.wifiHint}</small>
      </div>
      <SheetFooter>
        <button type="submit" form={formId} className="button-main" disabled={!ssid.trim()}>
          {A.connect}
        </button>
      </SheetFooter>
    </form>
  );
}

function Connecting({ at }: { at: Step & { s: "connecting" } }) {
  const items = [A.progress.login, A.progress.sent, A.progress.wifi(at.ssid), A.progress.waiting];
  return (
    <>
      <span className="step-of">{A.stepOf(2)}</span>
      <h3 className="add-node-title">{A.connecting}</h3>
      {at.press && <p className="notice-warn">{A.pressButton}</p>}
      <ul className="add-node-progress" aria-live="polite">
        {items.map((t, i) => (
          <li key={t} data-state={i < at.done ? "done" : i === at.done ? "now" : "later"}>
            {i < at.done ? <Icon name="check" size={16} /> : <span className="add-node-spin" aria-hidden="true" />}
            {t}
          </li>
        ))}
      </ul>
      {at.slow && <p className="notice-warn small">{A.slow}</p>}
    </>
  );
}

function AttachStep({ node, onDone }: { node: NodeView; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [systemId, setSystemId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    if (!systemId) return onDone();
    setBusy(true);
    try {
      await apiFetch(`/api/nodes/${node.id}/attach`, {
        method: "POST",
        json: { system_id: systemId, ...(name.trim() && { name: name.trim() }) },
      });
      await qc.invalidateQueries({ queryKey: ["nodes"] });
      toast.show(N.attached);
      onDone();
    } catch (err) {
      toast.show(errorText(err));
      setBusy(false);
    }
  };
  return (
    <>
      <span className="step-of">{A.stepOf(3)}</span>
      <h3 className="add-node-title">{A.whereTitle}</h3>
      <AttachForm node={node} systemId={systemId} onSystem={setSystemId} name={name} onName={setName} />
      {!systemId && <p className="muted small">{A.notNow}</p>}
      <SheetFooter>
        <button type="button" className="button-main" disabled={busy} onClick={() => void finish()}>
          {A.done}
        </button>
      </SheetFooter>
    </>
  );
}

function CodeIdStep({
  known,
  onMade,
  onBack,
}: {
  known?: string;
  onMade: (id: string, made: NodeCreatedView) => void;
  onBack?: () => void;
}) {
  const formId = useId();
  const [id, setId] = useState(known ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = NodeIdSchema.safeParse(id.trim()).success;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      onMade(id.trim(), await makeLogin(id.trim(), Boolean(known)));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return (
    <form id={formId} className="stack" onSubmit={submit}>
      {!known && <TextField label={A.nodeId} required hint={A.nodeIdHint} value={id} onChange={setId} />}
      {onBack && (
        <button type="button" className="link-button add-node-alt" onClick={onBack}>
          {A.useBluetooth}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      <SheetFooter>
        <button type="submit" form={formId} className="button-main" disabled={!valid || busy}>
          {A.makeCode}
        </button>
      </SheetFooter>
    </form>
  );
}
