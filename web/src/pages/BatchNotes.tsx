import type { TimelineEvent } from "@rhizel/shared";
import { useState } from "react";
import { useBatchNotes } from "../api/plantQueries";
import { Card } from "../components/kit";
import { loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { TimelineList } from "../components/Timeline";
import { strings } from "../strings";
import { EntrySheet } from "./History";
import { NoteForm } from "./plant/forms";

const SHOWN = 5;

/**
 * A seed batch's notes: the newest five, See all above that, and Note to write one. Notes are written, read,
 * edited and deleted in the same sheets as a plant's. A done batch keeps them and can still get one.
 */
export function BatchNotes({ batchId, sub }: { batchId: string; sub: string }) {
  const notes = useBatchNotes(batchId);
  const [sheet, setSheet] = useState<"add" | "all" | null>(null);
  const [open, setOpen] = useState<TimelineEvent | null>(null);
  const owner = { batchId };
  const all = notes.data ?? [];
  const n = all.length;
  const openNote = (e: TimelineEvent) => {
    setSheet(null);
    setOpen(e);
  };
  return (
    <section className="stack-tight" aria-label={strings.batch.notes}>
      <div className="section-h">
        <h2>
          {strings.batch.notes}
          {n > 0 && n <= SHOWN && <span className="section-h-count tabular">{n}</span>}
        </h2>
        <span className="section-h-links">
          {n > SHOWN && (
            <button type="button" className="link-button" onClick={() => setSheet("all")}>
              {strings.photos.seeAll(n)}
            </button>
          )}
          <button type="button" className="link-button" onClick={() => setSheet("add")}>
            {strings.batch.addNote}
          </button>
        </span>
      </div>
      {!notes.data ? (
        notes.error ? (
          <p className="form-error" role="alert">
            {loadErrorText(notes.error)}
          </p>
        ) : (
          <Skeleton kind="rows" rows={1} />
        )
      ) : n > 0 ? (
        <Card pad>
          <TimelineList events={all.slice(0, SHOWN)} onOpen={openNote} clamp />
        </Card>
      ) : (
        <Card>
          <p className="muted small photo-empty">{strings.batch.noNotes}</p>
        </Card>
      )}
      <Sheet open={sheet === "add"} title={strings.plant.noteTitle} sub={sub} onClose={() => setSheet(null)}>
        <NoteForm owner={owner} onDone={() => setSheet(null)} />
      </Sheet>
      <Sheet
        open={sheet === "all"}
        title={strings.batch.notes}
        sub={sub}
        onClose={() => setSheet(null)}
        closeLabel={strings.actions.close}
      >
        <TimelineList events={all} onOpen={openNote} clamp />
      </Sheet>
      <EntrySheet owner={owner} event={open} onClose={() => setOpen(null)} />
    </section>
  );
}
