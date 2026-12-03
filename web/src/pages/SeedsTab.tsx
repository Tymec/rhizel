import type { PacketView } from "@rhizel/shared";
import { type CSSProperties, useState } from "react";
import { usePackets } from "../api/packetQueries";
import { useSpeciesList } from "../api/queries";
import { Card, EmptyBox, GroupHeader } from "../components/kit";
import { PacketRow } from "../components/PacketParts";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";
import { useWide } from "../useWide";

const S = strings.packets;

/**
 * Propagate › Seeds (design: seed stash). The server orders packets (sow soon, old, then oldest first). Phones get
 * one list; wide screens group them by species in columns, a group placed where its first packet falls.
 */
export function SeedsTab() {
  const [usedUp, setUsedUp] = useState(false);
  // Used-up packets come along (hidden until asked for), so the toggle can say how many there are.
  const packets = usePackets({ include_used_up: true });
  const species = useSpeciesList();
  const wide = useWide();
  const common = (id: string) => species.data?.find((s) => s.id === id)?.names.common ?? id;

  if (packets.error) return <p className="form-error">{loadErrorText(packets.error)}</p>;
  if (!packets.data) return <Skeleton kind="cards" rows={2} />;
  const inUse = packets.data.filter((p) => !p.used_up);
  const gone = packets.data.filter((p) => p.used_up);

  const groups = new Map<string, PacketView[]>();
  for (const p of inUse) groups.set(p.species_id, [...(groups.get(p.species_id) ?? []), p]);

  return (
    <>
      {inUse.length === 0 && gone.length === 0 && <EmptyBox icon="propagate" text={S.none} />}
      {inUse.length > 0 &&
        (wide ? (
          <div className="stack stagger seed-groups">
            {[...groups.entries()].map(([sid, list], i) => (
              <div key={sid} style={{ "--i": i } as CSSProperties}>
                <GroupHeader title={common(sid)} count={list.length} />
                <Card>
                  {list.map((p) => (
                    <PacketRow key={p.id} p={p} common={common} />
                  ))}
                </Card>
              </div>
            ))}
          </div>
        ) : (
          <Card>
            {inUse.map((p) => (
              <PacketRow key={p.id} p={p} common={common} />
            ))}
          </Card>
        ))}
      {usedUp && gone.length > 0 && (
        <div className="seed-groups">
          <GroupHeader title={S.usedUpGroup} count={gone.length} />
          <Card>
            {gone.map((p) => (
              <PacketRow key={p.id} p={p} common={common} />
            ))}
          </Card>
        </div>
      )}
      {gone.length > 0 && (
        <button type="button" className="link-button" onClick={() => setUsedUp((v) => !v)}>
          {usedUp ? S.hideUsedUp : S.showUsedUp(gone.length)}
        </button>
      )}
    </>
  );
}
