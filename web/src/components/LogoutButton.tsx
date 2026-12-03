import { useState } from "react";
import { useNavigate } from "react-router";
import { ApiRequestError } from "../api/client";
import { useLogout } from "../api/queries";
import { clearOutbox, useOutbox } from "../offline/outbox";
import { strings } from "../strings";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";
import { useToast } from "./Toast";

/** Log out action with offline-queue guard (shared between SideNav on desktop and Settings on phone). */
export function LogoutButton({
  variant = "button",
  collapsed = false,
}: {
  variant?: "button" | "footer";
  collapsed?: boolean;
}) {
  const logout = useLogout();
  const navigate = useNavigate();
  const outbox = useOutbox();
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  // Waiting changes are dropped only once the server has really logged this phone out: offline, nothing changes.
  const leave = (dropQueue = false) =>
    logout.mutate(undefined, {
      onSuccess: async () => {
        if (dropQueue) await clearOutbox();
        navigate("/login", { replace: true });
      },
      onError: (err) => {
        if (err instanceof ApiRequestError && (err.code === "offline" || err.code === "network"))
          toast.show(strings.offline.needsConnection);
        else navigate("/login", { replace: true });
      },
    });
  return (
    <>
      <button
        type="button"
        className={variant === "footer" ? "side-nav-logout" : "button-soft"}
        title={variant === "footer" && collapsed ? strings.actions.logOut : undefined}
        disabled={logout.isPending}
        onClick={() => (outbox.length ? setAsking(true) : leave())}
      >
        {variant === "footer" && <Icon name="logout" size={15} />}
        <span className={variant === "footer" ? "side-nav-label" : undefined}>{strings.actions.logOut}</span>
      </button>
      {/* Changes made offline live only on this phone: logging out would lose them, so ask first. */}
      <Sheet
        open={asking}
        title={strings.offline.logoutTitle(outbox.length)}
        sub={strings.offline.logoutBody}
        onClose={() => setAsking(false)}
        footer={
          <button
            type="button"
            className="button-danger"
            onClick={() => {
              setAsking(false);
              leave(true);
            }}
          >
            {strings.offline.logoutAnyway}
          </button>
        }
      >
        {null}
      </Sheet>
    </>
  );
}
