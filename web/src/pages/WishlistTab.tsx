import { type WishView, wishName } from "@rhizel/shared";
import { useState } from "react";
import { useSpeciesList } from "../api/queries";
import { useWishes } from "../api/wishQueries";
import { Card, GroupHeader } from "../components/kit";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { WishForm, WishRow, WishSheet } from "../components/WishParts";
import { strings } from "../strings";
import { useWide } from "../useWide";

const S = strings.wishes;

/**
 * Propagate › Wishlist (design: wishlist). The server orders wishes: Ready (newest first), Waiting (soonest first),
 * then Got. Phones get one list; wide screens put Ready and Waiting side by side.
 */
export function WishlistTab() {
  const [showGot, setShowGot] = useState(false);
  // Got wishes come along (hidden until asked for), so the toggle can say how many there are.
  const wishes = useWishes({ include_got: true });
  const species = useSpeciesList();
  const wide = useWide();
  const [open, setOpen] = useState<{ id: string; editing: boolean } | null>(null);
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;

  if (wishes.error) return <p className="form-error">{errorText(wishes.error)}</p>;
  if (!wishes.data) return <Skeleton kind="cards" rows={2} />;
  const ready = wishes.data.filter((w) => !w.got_at && w.ready);
  const waiting = wishes.data.filter((w) => !w.got_at && !w.ready);
  const got = wishes.data.filter((w) => w.got_at);
  const current = open ? wishes.data.find((w) => w.id === open.id) : undefined;
  // Got it opens the packet form or Add plant prefilled from the wish; wired in with the Got it flow.
  const onGotIt = (_w: WishView) => {};

  const group = (title: string, list: WishView[]) =>
    list.length > 0 && (
      <div>
        <GroupHeader title={title} count={list.length} />
        <Card>
          {list.map((w) => (
            <WishRow key={w.id} w={w} common={common} onOpen={() => setOpen({ id: w.id, editing: false })} />
          ))}
        </Card>
      </div>
    );

  return (
    <>
      {ready.length + waiting.length === 0 && <p className="muted">{S.none}</p>}
      {wide ? (
        (ready.length > 0 || waiting.length > 0) && (
          <div className="wish-columns">
            {group(S.ready, ready) || <div />}
            {group(S.waiting, waiting) || <div />}
          </div>
        )
      ) : (
        <>
          {group(S.ready, ready)}
          {group(S.waiting, waiting)}
        </>
      )}
      {showGot && group(S.got, got)}
      {got.length > 0 && (
        <button type="button" className="link-button" onClick={() => setShowGot((v) => !v)}>
          {showGot ? S.hideGot : S.showGot(got.length)}
        </button>
      )}
      {current && !open?.editing && (
        <WishSheet
          wish={current}
          onClose={() => setOpen(null)}
          onGotIt={onGotIt}
          onEdit={() => setOpen({ id: current.id, editing: true })}
        />
      )}
      <Sheet
        open={!!current && !!open?.editing}
        title={S.editTitle}
        sub={current ? wishName(current, common) : undefined}
        onClose={() => setOpen(null)}
      >
        {current && open?.editing && (
          <WishForm wish={current} onDone={() => setOpen({ id: current.id, editing: false })} />
        )}
      </Sheet>
    </>
  );
}
