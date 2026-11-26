import qrcode from "qrcode-generator";
import { useMemo } from "react";
import { strings } from "../../strings";
import { useToast } from "../Toast";

const A = strings.nodes.add;

/** The fallback for phones without Bluetooth: one code (and its QR) for the node's setup page, shown once. */
export function SetupCode({ id, code, password }: { id: string; code: string | null; password: string }) {
  const toast = useToast();
  const qr = useMemo(() => {
    if (!code) return null;
    const q = qrcode(0, "M");
    q.addData(code);
    q.make();
    return q.createDataURL(4, 8);
  }, [code]);
  return (
    <div className="stack">
      <div className="kit-card setup-code">
        {qr && <img src={qr} alt={A.qr} className="setup-qr" />}
        <div className="stack-tight">
          {code && (
            <>
              <span className="field-label">{A.codeTitle}</span>
              <code className="setup-code-text">{code}</code>
            </>
          )}
          <span className="field-label">{A.passwordPart}</span>
          <span className="setup-password">{password}</span>
        </div>
      </div>
      {code && (
        <button
          type="button"
          className="button-soft"
          onClick={() => void navigator.clipboard?.writeText(code).then(() => toast.show(A.copied))}
        >
          {A.copy}
        </button>
      )}
      <p className="notice-warn small">{A.onceOnly}</p>
      <p className="muted small">{A.codeSteps(id)}</p>
    </div>
  );
}
