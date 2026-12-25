import type { Photo } from "@rhizel/shared";
import { useState } from "react";
import Markdown, { type Components, defaultUrlTransform } from "react-markdown";
import { strings } from "../../strings";
import { PhotoViewerSheet } from "../photos/PhotoViewerSheet";
import { splitIfBlocks } from "./ifBlocks";

const S = strings.guides;
const PHOTO = "photo:";

/** Only web and mail links stay links; the photo addresses are ours and are never fetched as they are. */
const url = (value: string, key: string) => (key === "src" ? value : defaultUrlTransform(value));

/**
 * A guide's text as a page. Raw HTML is not run (react-markdown shows it as text), and the only images drawn are the
 * grower's own photos. Loaded lazily, with the Markdown library: see LazyGuideDoc.
 */
export default function GuideDoc({ body, photos, name }: { body: string; photos: Photo[]; name: string }) {
  const [open, setOpen] = useState<Photo | null>(null);
  const byId = new Map(photos.map((p) => [p.id, p]));
  const components: Components = {
    h1: "h2",
    a: ({ href, children }) =>
      href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      ) : (
        <span>{children}</span>
      ),
    img: ({ src, alt }) => {
      const source = typeof src === "string" ? src : "";
      if (!source.toLowerCase().startsWith(PHOTO)) return <span className="guide-missing">{S.photoNotShown}</span>;
      const photo = byId.get(source.slice(PHOTO.length).toLowerCase());
      if (!photo) return <span className="guide-missing">{S.photoMissing}</span>;
      const caption = alt || photo.caption;
      return (
        <span className="guide-figure">
          <button
            type="button"
            className="photo-open"
            aria-label={caption || strings.photo.viewerTitle}
            onClick={() => setOpen(photo)}
          >
            <img src={photo.full_url} alt={caption ?? ""} width={photo.width} height={photo.height} loading="lazy" />
          </button>
          {caption && <span className="guide-caption">{caption}</span>}
        </span>
      );
    },
  };
  const inline = (text: string) => (
    <Markdown
      components={components}
      urlTransform={url}
      allowedElements={["a", "em", "strong", "code"]}
      unwrapDisallowed
    >
      {text}
    </Markdown>
  );
  return (
    <div className="guide-doc">
      {splitIfBlocks(body).map((part, i) =>
        part.type === "text" ? (
          <Markdown key={i} components={components} urlTransform={url}>
            {part.text}
          </Markdown>
        ) : (
          <div key={i} className="guide-ifs">
            {part.lines.map((l, j) => (
              <p key={j}>
                <b>{inline(l.when)}</b>→ {inline(l.answer)}
              </p>
            ))}
          </div>
        ),
      )}
      <PhotoViewerSheet photo={open} ownerName={name} onClose={() => setOpen(null)} />
    </div>
  );
}
