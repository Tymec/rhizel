import type { Point } from "./strokes";

/**
 * Zoom for the feedback picture. Zoom 1 is the whole picture fitted in its frame; above that the frame scrolls. The
 * marks are kept in the picture's own pixels, so zooming and scrolling never move them: only where a pointer lands
 * is worked out from where the canvas is on screen right now.
 */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
/** One press of a zoom button. */
export const ZOOM_STEP = 1.5;

type Box = { left: number; top: number; width: number; height: number };
/** A spot in the picture as fractions of its size (0 to 1), and the screen point it should sit under. */
export type Anchor = { fx: number; fy: number; x: number; y: number };

export const clampZoom = (z: number): number =>
  Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : MIN_ZOOM;

export const zoomIn = (z: number): number => clampZoom(z * ZOOM_STEP);
export const zoomOut = (z: number): number => clampZoom(z / ZOOM_STEP);

/** The scale that fits the whole picture in the frame; a small picture is never blown up. */
export function fitScale(frameW: number, frameH: number, imgW: number, imgH: number): number {
  if (!(frameW > 0 && frameH > 0 && imgW > 0 && imgH > 0)) return 1;
  return Math.min(1, frameW / imgW, frameH / imgH);
}

/** The canvas's size on screen (CSS px) at a zoom; null until the frame has been measured. */
export function shownSize(
  frameW: number,
  frameH: number,
  imgW: number,
  imgH: number,
  zoom: number,
): { width: number; height: number } | null {
  if (!(frameW > 0 && frameH > 0 && imgW > 0 && imgH > 0)) return null;
  const scale = fitScale(frameW, frameH, imgW, imgH) * clampZoom(zoom);
  // Whole pixels: fitted, the tight side is the frame's own (whole) size and not a hair more, so nothing scrolls.
  return { width: Math.max(1, Math.round(imgW * scale)), height: Math.max(1, Math.round(imgH * scale)) };
}

/** A pointer's place in the picture's own pixels, whatever the zoom and scroll: `rect` is the canvas on screen. */
export function imagePoint(rect: Box, imgW: number, imgH: number, clientX: number, clientY: number): Point {
  const sx = rect.width ? imgW / rect.width : 1;
  const sy = rect.height ? imgH / rect.height : 1;
  return { x: (clientX - rect.left) * sx, y: (clientY - rect.top) * sy };
}

/** Which spot of the picture is under a screen point; the middle when the canvas has no size yet. */
export function anchorAt(rect: Box, clientX: number, clientY: number): { fx: number; fy: number } {
  return {
    fx: rect.width ? (clientX - rect.left) / rect.width : 0.5,
    fy: rect.height ? (clientY - rect.top) / rect.height : 0.5,
  };
}

/** How far the frame must scroll to bring the anchor's spot back under its screen point, once the canvas is at `rect`. */
export function scrollToAnchor(rect: Box, a: Anchor): { dx: number; dy: number } {
  return { dx: rect.left + a.fx * rect.width - a.x, dy: rect.top + a.fy * rect.height - a.y };
}

/** Ctrl/Cmd + wheel (and a trackpad pinch, which browsers send the same way): up zooms in, down zooms out. */
export function wheelZoom(zoom: number, deltaY: number, deltaMode = 0): number {
  // Lines and pages (a mouse wheel in Firefox) in rough pixels.
  const px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return clampZoom(zoom * Math.exp(-px * 0.002));
}

/** Two fingers: the zoom follows how far apart they are now against where they started. */
export function pinchZoom(startZoom: number, startDist: number, dist: number): number {
  if (!(startDist > 0 && dist > 0)) return clampZoom(startZoom);
  return clampZoom((startZoom * dist) / startDist);
}
