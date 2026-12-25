import type { GuideTarget } from "@rhizel/shared";
import { useState } from "react";
import { useLocation } from "react-router";
import { useGuidesFor } from "../../api/guideQueries";
import { strings } from "../../strings";
import { Card, Row } from "../kit";
import { Button } from "../parts/Button";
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
  const more = rest.length > 0 ? ` ${S.andMore(rest.length)}` : "";
  const row = { title: S.title, sub: `${first!.title}${more}`, chevron: true };
  if (!rest.length)
    return (
      <Card>
        <Row {...row} to={`/guides/${first!.id}`} state={state} />
      </Card>
    );
  return (
    <>
      <Card>
        <Row {...row} onClick={() => setOpen(true)} />
      </Card>
      <Sheet open={open} title={S.title} sub={name} onClose={() => setOpen(false)}>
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
          <Button to={`/guides/new?type=${type}&id=${encodeURIComponent(id)}`} state={state}>
            {S.writeFor(name)}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
