import { type Screen, useScreen } from "./useLiveVideo";

/** The picture live video is at. On its own, so the page around it isn't drawn again many times a second. */
export function LivePicture({ screen, alt }: { screen: Screen; alt: string }) {
  const src = useScreen(screen);
  return src && <img src={src} alt={alt} />;
}
