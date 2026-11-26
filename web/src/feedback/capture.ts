/**
 * A PNG of what's on screen: the viewport, `innerWidth × innerHeight` at the device pixel ratio.
 *
 * The app scrolls the window (no inner scroller on `.shell` / `.content`), so the clone of `<html>` is cut to the
 * viewport and the body is pulled up by the scroll offset. A margin, not a transform: a transformed body would become
 * the containing block of the fixed bottom nav, sheets and toasts and carry them off screen. Sticky bars still
 * stick, since the shifted layout is the scrolled one. Inner scrollers (an open sheet, the side nav) keep their
 * scroll through `restoreScrollPosition`, which also translates `<body>` by the window scroll; that one is swapped
 * for the margin. Anything marked `data-feedback-ignore` (the button) is left out. Errors go to the caller.
 * The library loads on the first capture, so it stays out of the main bundle.
 */
export async function capture(): Promise<Blob> {
  const { domToBlob } = await import("modern-screenshot");
  const root = document.documentElement;
  const x = window.scrollX;
  const y = window.scrollY;
  return domToBlob(root, {
    type: "image/png",
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio || 1,
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    features: { restoreScrollPosition: true },
    filter: (node) => !(node instanceof Element && node.hasAttribute("data-feedback-ignore")),
    onCloneNode: (clone) => {
      const body = clone instanceof Element ? clone.querySelector("body") : null;
      if (!body) return;
      body.style.transform = "";
      body.style.marginTop = `${-y}px`;
      body.style.marginLeft = `${-x}px`;
    },
  });
}
