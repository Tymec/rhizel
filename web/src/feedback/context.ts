import type { FeedbackContext } from "@rhizel/shared";
import { getAppearance } from "../theme";
import { cut, recentConsole } from "./consoleLog";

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
    route: cut(location.pathname + location.search, 500),
    app_version: cut(opts.appVersion, 100),
    viewport: { w: Math.max(1, Math.round(innerWidth)), h: Math.max(1, Math.round(innerHeight)) },
    dpr: Math.min(8, Math.max(0.5, devicePixelRatio || 1)),
    theme: { resolved: resolvedTheme(), appearance: getAppearance() },
    user_agent: cut(navigator.userAgent, 500),
    console: recentConsole(),
    ...(opts.captureError ? { capture_error: cut(opts.captureError, 500) } : {}),
  };
}
