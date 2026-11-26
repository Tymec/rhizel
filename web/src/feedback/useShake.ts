import { useEffect, useRef } from "react";

const FEEDBACK_EVENT = "rhizel:feedback";
/** Linear acceleration magnitude (m/s^2) for a deliberate phone shake. */
const LINEAR_THRESHOLD = 18;
/** Gravity-included fallback (~1 g = 9.81 m/s^2). */
const GRAVITY_THRESHOLD = 26;
/** Minimum gap between distinct shake peaks (ms) so one jerk isn't counted twice. */
const MIN_PEAK_GAP_MS = 120;
/** Number of peaks needed within the window to trigger. */
const PEAKS_REQUIRED = 3;
/** Sliding window for peaks (ms). */
const WINDOW_MS = 900;
/** Cooldown after firing (ms). */
const COOLDOWN_MS = 3000;

type MotionEventWithPermission = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

/** Trigger the feedback sheet from anywhere (e.g. Settings › Developer fallback on phone). */
export function openFeedback() {
  window.dispatchEvent(new CustomEvent(FEEDBACK_EVENT));
}

/** True on browsers (iOS Safari) that require a user-gesture call to DeviceMotionEvent.requestPermission(). */
export function needsShakePermission(): boolean {
  return (
    typeof DeviceMotionEvent !== "undefined" &&
    typeof (DeviceMotionEvent as MotionEventWithPermission).requestPermission === "function"
  );
}

/** Ask the browser for motion sensor permission (no-op where not required). */
export async function requestShakePermission(): Promise<boolean> {
  if (!needsShakePermission()) return true;
  try {
    const res = await (DeviceMotionEvent as MotionEventWithPermission).requestPermission!();
    return res === "granted";
  } catch {
    return false;
  }
}

/** Listen for deliberate phone shakes (devicemotion) and the custom feedback open event. */
export function useFeedbackTriggers(enabled: boolean, onTrigger: () => void) {
  const cb = useRef(onTrigger);
  cb.current = onTrigger;

  useEffect(() => {
    if (!enabled) return;
    const onOpen = () => cb.current();
    window.addEventListener(FEEDBACK_EVENT, onOpen);

    let peaks: number[] = [];
    let lastPeak = 0;
    let cooldownUntil = 0;

    const onMotion = (e: DeviceMotionEvent) => {
      if (document.hidden) return;
      const now = Date.now();
      if (now < cooldownUntil) return;
      const a = e.acceleration;
      const ag = e.accelerationIncludingGravity;
      let hit = false;
      if (a && (a.x !== null || a.y !== null || a.z !== null)) {
        const mag = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
        hit = mag >= LINEAR_THRESHOLD;
      } else if (ag && (ag.x !== null || ag.y !== null || ag.z !== null)) {
        const mag = Math.hypot(ag.x ?? 0, ag.y ?? 0, ag.z ?? 0);
        hit = Math.abs(mag - 9.81) >= GRAVITY_THRESHOLD - 9.81;
      }
      if (!hit || now - lastPeak < MIN_PEAK_GAP_MS) return;
      lastPeak = now;
      peaks = [...peaks.filter((t) => now - t <= WINDOW_MS), now];
      if (peaks.length >= PEAKS_REQUIRED) {
        peaks = [];
        cooldownUntil = now + COOLDOWN_MS;
        cb.current();
      }
    };

    window.addEventListener("devicemotion", onMotion);
    return () => {
      window.removeEventListener(FEEDBACK_EVENT, onOpen);
      window.removeEventListener("devicemotion", onMotion);
    };
  }, [enabled]);
}
