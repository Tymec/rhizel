import type { FeedbackContext } from "@rhizel/shared";
import { getAppearance } from "../theme";
import { recentConsole } from "./consoleLog";

function resolvedTheme(): "light" | "dark" {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "light" || chosen === "dark") return chosen;
  try {
    return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function buildContext(opts: { appVersion: string; captureError?: string }): FeedbackContext {
  return {
    route: (location.pathname + location.search).slice(0, 500),
    app_version: opts.appVersion.slice(0, 100),
    viewport: { w: Math.max(1, Math.round(innerWidth)), h: Math.max(1, Math.round(innerHeight)) },
    dpr: Math.min(8, Math.max(0.5, devicePixelRatio || 1)),
    theme: { resolved: resolvedTheme(), appearance: getAppearance() },
    user_agent: navigator.userAgent.slice(0, 500),
    console: recentConsole(),
    ...(opts.captureError ? { capture_error: opts.captureError.slice(0, 500) } : {}),
  };
}
