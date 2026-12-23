import { type ReactNode, useState } from "react";
import { strings } from "../../strings";
import { Card, Row } from "../kit";
import { Sheet } from "../Sheet";

const S = strings.cameras;

/** An example address; the parts to change are marked. Addresses are made up. */
type Part = string | { change: string };
type Guide = { key: string; title: string; sub: string; address?: Part[]; note?: string };

const GUIDES: Guide[] = [
  {
    key: "ha",
    title: S.homeAssistant,
    sub: S.homeAssistantSub,
    address: ["http://", { change: "192.168.1.20" }, ":8123/api/camera_proxy/", { change: "camera.tent" }],
    note: S.homeAssistantNote,
  },
  {
    key: "go2rtc",
    title: S.go2rtc,
    sub: S.go2rtcSub,
    address: ["http://", { change: "192.168.1.30" }, ":1984/api/frame.jpeg?src=", { change: "shelf" }],
    note: S.go2rtcNote,
  },
  {
    key: "esp32",
    title: S.esp32,
    sub: S.esp32Sub,
    address: ["http://", { change: "192.168.1.40" }, "/capture"],
    note: S.esp32Note,
  },
  { key: "other", title: S.other, sub: S.otherSub },
];

const plain = (parts: Part[]) => parts.map((p) => (typeof p === "string" ? p : p.change)).join("");

function Example({ address, note }: { address: Part[]; note?: string }): ReactNode {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  // Over plain http on a home network the browser may offer no clipboard: the address stays selectable.
  const copy = () =>
    (navigator.clipboard ? navigator.clipboard.writeText(plain(address)) : Promise.reject()).then(
      () => setCopied("yes"),
      () => setCopied("no"),
    );
  return (
    <div className="cam-example">
      <code>{address.map((p) => (typeof p === "string" ? p : <mark key={p.change}>{p.change}</mark>))}</code>
      <p className="muted small">{[S.helpChange, note].filter(Boolean).join(" ")}</p>
      <button type="button" className="button-outline cam-copy" onClick={copy}>
        {copied === "yes" ? S.copied : S.copy}
      </button>
      {copied === "no" && (
        <p className="muted small" role="status">
          {S.copyFailed}
        </p>
      )}
    </div>
  );
}

export function HelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <Sheet open={open} title={S.helpTitle} sub={S.helpSub} closeLabel={strings.actions.close} onClose={onClose}>
      <p className="muted small">{S.helpIntro}</p>
      <Card>
        {GUIDES.map((g) => (
          <div key={g.key}>
            {g.address ? (
              <Row title={g.title} sub={g.sub} onClick={() => setPicked(picked === g.key ? null : g.key)} chevron />
            ) : (
              <Row title={g.title} sub={g.sub} />
            )}
            {g.address && picked === g.key && <Example address={g.address} note={g.note} />}
          </div>
        ))}
      </Card>
    </Sheet>
  );
}
