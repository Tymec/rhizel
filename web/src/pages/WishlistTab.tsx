import { type WishView, wishName } from "@rhizel/shared";
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useSpeciesList } from "../api/queries";
import { useWishes } from "../api/wishQueries";
import { Card, EmptyBox, GroupHeader } from "../components/kit";
import { PacketForm } from "../components/PacketParts";
import { loadErrorText } from "../components/SaveForm";
import { Sheet, SheetFooter } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { WishForm } from "../components/WishForm";
import { commonOf, WishRow } from "../components/WishParts";
import { WishAlreadyGot, WishSheet } from "../components/WishSheet";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { detourFor, endDetour } from "../wishDetour";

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
  // Add as seed packet: the packet form, filled from the wish (and the species added on the way, if any).
  const [packetFor, setPacketFor] = useState<{ id: string; speciesId?: string } | null>(null);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const common = commonOf(species.data);

  // Back on this entry from the new-species detour (Back, or Save there): reopen the packet form, with the species
  // added on the way. Read on every visit to this entry, so StrictMode and Forward-then-Back behave the same.
  const { key } = useLocation();
  useEffect(() => {
    const d = detourFor(key);
    if (d?.form === "packet") setPacketFor({ id: d.wishId, speciesId: d.species });
  }, [key]);
  const closePacket = () => {
    endDetour();
    setPacketFor(null);
  };

  // Opened directly with the detour's fallback URL (?wish=&got=1&species=): reopen its packet form, then tidy the URL.
  const back = params.get("got") === "1" ? params.get("wish") : null;
  const backSpecies = params.get("species") ?? undefined;
  // Waits for the species too: an unknown ?species= is dropped, so the form falls back to the wish's own (or none).
  // Species that fail to load don't hold the params forever: the form opens without the new one.
  const backReady = !!back && !!wishes.data && (!!species.data || !!species.error);
  useEffect(() => {
    if (!backReady || !back) return;
    const speciesId = species.data?.some((s) => s.id === backSpecies) ? backSpecies : undefined;
    if (wishes.data?.some((w) => w.id === back && !w.got_at)) setPacketFor({ id: back, speciesId });
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const k of ["wish", "got", "species"]) next.delete(k);
        return next;
      },
      { replace: true },
    );
  }, [backReady, back, backSpecies, wishes.data, species.data, setParams]);

  if (wishes.error) return <p className="form-error">{loadErrorText(wishes.error)}</p>;
  if (!wishes.data) return <Skeleton kind="cards" rows={2} />;
  const ready = wishes.data.filter((w) => !w.got_at && w.ready);
  const waiting = wishes.data.filter((w) => !w.got_at && !w.ready);
  const got = wishes.data.filter((w) => w.got_at);
  const current = open ? wishes.data.find((w) => w.id === open.id) : undefined;
  const gotWish = packetFor ? wishes.data.find((w) => w.id === packetFor.id) : undefined;
  // Seeds become a packet here; a plant or a cutting goes to Add plant.
  const onGotIt = (w: WishView) => {
    setOpen(null);
    if (w.form === "seeds") setPacketFor({ id: w.id });
    else navigate(`/plants/new?wish=${w.id}`);
  };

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
      {ready.length + waiting.length === 0 && <EmptyBox icon="propagate" text={S.none} />}
      {wide ? (
        (ready.length > 0 || waiting.length > 0) && (
          <div className={ready.length > 0 && waiting.length > 0 ? "wish-columns" : "stack seed-groups"}>
            {group(S.ready, ready)}
            {group(S.waiting, waiting)}
          </div>
        )
      ) : (
        <>
          {group(S.ready, ready)}
          {group(S.waiting, waiting)}
        </>
      )}
      {showGot && <div className="seed-groups">{group(S.got, got)}</div>}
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
        // Cancel goes back to the wish, as Save does.
        onClose={() => setOpen(current ? { id: current.id, editing: false } : null)}
      >
        {current && open?.editing && (
          <WishForm wish={current} onDone={() => setOpen({ id: current.id, editing: false })} />
        )}
      </Sheet>
      <Sheet
        open={!!gotWish}
        title={strings.packets.addTitle}
        sub={gotWish ? S.fromWish(wishName(gotWish, common)) : undefined}
        onClose={closePacket}
      >
        {/* Got meanwhile (a refused save, another tab): the form could only fail. */}
        {gotWish?.got_at && <WishAlreadyGot wish={gotWish} />}
        {/* The species fill the form (a written name may match one): wait for them. */}
        {gotWish && !gotWish.got_at && (species.data || species.error) && (
          <PacketForm
            key={`${gotWish.id}:${packetFor?.speciesId ?? ""}`}
            wish={gotWish}
            speciesId={packetFor?.speciesId}
            onDone={closePacket}
            renderLayout={(body, actions) => (
              <>
                {body}
                <SheetFooter>{actions}</SheetFooter>
              </>
            )}
          />
        )}
      </Sheet>
    </>
  );
}
