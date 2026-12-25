import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { useCameraLive, useFrame } from "../../api/cameraQueries";
import { ApiRequestError } from "../../api/client";
import { useOnline } from "../../offline/online";
import { usePageVisible } from "./useOnScreen";
import { playLive } from "./video";

/** A video that played this long and then broke off is started again by itself; a shorter one counts as failed. */
const STEADY_MS = 10_000;
const AGAIN_MS = 1000;
/** Between tries while Rhizel restarts behind its proxy. */
const AWAY_MS = 5000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The proxy's own error page while Rhizel restarts: says nothing about the camera. */
const restarting = (err: unknown) =>
  err instanceof ApiRequestError && err.status >= 502 && err.status <= 504 && err.code !== "busy";

/** The picture that plays now, apart from React's state: only what shows it draws again with every one. */
export class Screen {
  src: string | null = null;
  /** The one before: a view that is just opening may still load it. */
  private last: string | null = null;
  private next: Blob | null = null;
  private busy = false;
  private cleared = 0;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  current = () => this.src;

  /** Shows a picture once it is ready to draw. A slow phone skips the ones that came meanwhile. */
  async show(jpeg: Blob) {
    this.next = jpeg;
    if (this.busy) return;
    this.busy = true;
    const turn = this.cleared;
    while (this.next) {
      const src = URL.createObjectURL(this.next);
      this.next = null;
      const image = new Image();
      image.src = src;
      // One broken picture is skipped; the next is on its way.
      const good = await (image.decode?.() ?? Promise.resolve()).then(
        () => true,
        () => false,
      );
      if (good && turn === this.cleared) this.set(src);
      else URL.revokeObjectURL(src);
    }
    this.busy = false;
  }

  clear() {
    this.cleared++;
    this.next = null;
    this.set(null);
    this.set(null);
  }

  private set(src: string | null) {
    if (this.last) URL.revokeObjectURL(this.last);
    this.last = this.src;
    this.src = src;
    for (const tell of this.listeners) tell();
  }
}

export const useScreen = (screen: Screen) => useSyncExternalStore(screen.subscribe, screen.current);

export type LiveVideo = ReturnType<typeof useLiveVideo>;

/**
 * Live video of one camera, from `start` until `stop` or until its page is left. It pauses while the page is hidden
 * or Rhizel can't be reached, or while `held`, and goes on by itself. Null for a camera without a live address.
 */
export function useLiveVideo(id: string, url: string | null, held = false) {
  const online = useOnline();
  const visible = usePageVisible();
  const [state, setState] = useState<"off" | "connecting" | "playing" | "failed">("off");
  /** Why it failed, when it isn't the camera's fault. */
  const [reason, setReason] = useState<string | null>(null);
  /** Something was shown since it was started. */
  const [seen, setSeen] = useState(false);
  const [endedAt, setEndedAt] = useState(0);
  const [screen] = useState(() => new Screen());
  useEffect(() => () => screen.clear(), [screen]);

  const on = url !== null && (state === "connecting" || state === "playing");
  const active = on && online && visible && !held;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new address starts it again
  useEffect(() => {
    if (!active) return;
    const stop = new AbortController();
    const { signal } = stop;
    /** When this connection's first picture was on screen. */
    let since: number | null = null;
    const forget = screen.subscribe(() => {
      if (signal.aborted || since !== null) return;
      since = Date.now();
      setSeen(true);
      setState("playing");
    });
    const play = async () => {
      let brokeOff = false;
      for (;;) {
        since = null;
        /** The connection broke while it played, as when the phone changes Wi-Fi: worth one more try. */
        let again = false;
        try {
          await playLive(id, signal, (jpeg) => void screen.show(jpeg));
        } catch (err) {
          // Rhizel itself is out of reach: it goes on once it is back.
          if (signal.aborted || (err instanceof ApiRequestError && err.code === "network")) return;
          if (restarting(err)) {
            await wait(AWAY_MS);
            if (signal.aborted) return;
            continue;
          }
          again = err instanceof TypeError && since !== null && !brokeOff;
          setReason(err instanceof ApiRequestError && err.code === "busy" ? err.message : null);
        }
        if (signal.aborted) return;
        const steady = since !== null && Date.now() - since >= STEADY_MS;
        brokeOff = again && !steady;
        if (!steady && !again) {
          setEndedAt(Date.now());
          setState("failed");
          return;
        }
        setState("connecting");
        await wait(AGAIN_MS);
        if (signal.aborted) return;
      }
    };
    void play();
    return () => {
      stop.abort();
      forget();
      setState((s) => (s === "playing" ? "connecting" : s));
    };
  }, [active, id, url, screen]);

  const start = useCallback(() => {
    setReason(null);
    setSeen(false);
    setState("connecting");
  }, []);
  const stop = useCallback(() => {
    setEndedAt(Date.now());
    setState("off");
  }, []);
  return {
    on,
    playing: on && state === "playing",
    failed: url !== null && state === "failed",
    reason,
    seen,
    endedAt,
    screen,
    start,
    stop,
  };
}

/**
 * Whether the video's last picture is what to show: while it plays or carries on, and afterwards until an ordinary
 * picture newer than it is in. The one from before the video would be old by then.
 */
export function showsVideo(
  video: LiveVideo | undefined,
  live: ReturnType<typeof useCameraLive>,
  picture: ReturnType<typeof useFrame>,
): boolean {
  if (!video?.seen) return false;
  if (video.on) return true;
  const frame = live.data?.frame;
  return live.dataUpdatedAt < video.endedAt || (Boolean(frame) && !picture.error && picture.frame?.id !== frame?.id);
}
