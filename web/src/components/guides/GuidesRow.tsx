import type { GuideTarget } from "@rhizel/shared";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useGuidesFor } from "../../api/guideQueries";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Card, Row } from "../kit";
import { Sheet } from "../Sheet";
import { coversLabel } from "./words";

const S = strings.guides;

/**
 * The one quiet line at the bottom of a thing's page. Nothing at all unless a guide reaches it: no heading, no empty
 * state, no placeholder while it loads.
 */
export function GuidesRow({ type, id, name }: { type: GuideTarget; id: string; name: string }) {
  const guides = useGuidesFor(type, id).data;
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  if (!guides?.length) return null;
  const [first, ...rest] = guides;
  // The guide page's way back leads here.
  const state = { back: { to: pathname, label: name } };
  const body = (
    <>
      <span>{S.title}</span>
      <span className="guides-row-end">
        <span className="muted small ellipsis">{first!.title}</span>
        {rest.length > 0 && <span className="muted small guides-row-more">{S.andMore(rest.length)}</span>}
        <Icon name="forward" size={16} />
      </span>
    </>
  );
  if (!rest.length)
    return (
      <Link to={`/guides/${first!.id}`} state={state} className="room-fold guides-row">
        {body}
      </Link>
    );
  return (
    <>
      <button type="button" className="room-fold guides-row" onClick={() => setOpen(true)}>
        {body}
      </button>
      <Sheet open={open} title={S.title} sub={name} closeLabel={strings.actions.close} onClose={() => setOpen(false)}>
        <div className="stack">
          <Card>
            {guides.map((g) => (
              <Row
                key={g.id}
                to={`/guides/${g.id}`}
                state={state}
                title={g.title}
                sub={coversLabel(g.covers)}
                chevron
              />
            ))}
          </Card>
          <Link
            to={`/guides/new?type=${type}&id=${encodeURIComponent(id)}`}
            state={state}
            className="button-soft as-link"
          >
            {S.writeFor(name)}
          </Link>
        </div>
      </Sheet>
    </>
  );
}
