import { type ProductView, relTime, type TimelineEvent, todayIn } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useSettings } from "../api/careQueries";
import {
  entryRef,
  type Harvest,
  type NoteOwner,
  recreateEntry,
  refreshOwner,
  useDeleteEntry,
  useHarvests,
  usePatchJournal,
  usePlant,
  useTimeline,
} from "../api/plantQueries";
import { invalidateUses } from "../api/queries";
import { useSingleFlight } from "../api/singleFlight";
import { TextArea } from "../components/fields";
import { UsageSheet, usageOf } from "../components/gear/UsageSheet";
import { HarvestSheet } from "../components/HarvestSheet";
import { Card, EmptyState, TopBar } from "../components/kit";
import { PhotoViewer } from "../components/PhotoViewer";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { eventText, graduatedFrom, TIMELINE_FILTERS, type TimelineFilter, TimelineList } from "../components/Timeline";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { LooksEditForm } from "./plant/looks";

function monthOf(iso: string, tz?: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: tz });
  } catch {
    return new Date(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  }
}

/** The whole history: grouped by month, with filters (UI design §6.3). */
export function History() {
  const { id = "" } = useParams();
  const plant = usePlant(id);
  const timeline = useTimeline(id);
  const tz = useSettings().data?.timezone;
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [open, setOpen] = useState<TimelineEvent | null>(null);
  const navigate = useNavigate();
  const openEntry = (e: TimelineEvent) => {
    const batch = graduatedFrom(e);
    if (batch) void navigate(`/batches/${batch}`);
    else setOpen(e);
  };
  const shown = (timeline.data ?? []).filter(TIMELINE_FILTERS[filter]);
  const months = new Map<string, TimelineEvent[]>();
  for (const e of shown) {
    const m = monthOf(e.time, tz);
    months.set(m, [...(months.get(m) ?? []), e]);
  }

  return (
    <section className="page page-narrow stack">
      <TopBar
        backTo={`/plants/${id}`}
        backLabel={plant.data?.name ?? strings.pages.plants}
        title={strings.history.title}
      />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{strings.history.title}</h1>
          <p className="muted">
            {[plant.data?.name, `${shown.length} ${shown.length === 1 ? "entry" : "entries"}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </header>
      <div className="filter-chips" role="group" aria-label={strings.history.title}>
        {(Object.keys(TIMELINE_FILTERS) as TimelineFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            className="chip-button"
            aria-pressed={f === filter}
            onClick={() => setFilter(f)}
          >
            {strings.history.filters[f]}
          </button>
        ))}
      </div>
      {timeline.error && <p className="form-error">{loadErrorText(timeline.error)}</p>}
      {timeline.data && shown.length === 0 && <EmptyState title={strings.history.empty} />}
      {[...months.entries()].map(([month, events]) => (
        <div key={month} className="stack-tight">
          <div className="month-h">{month}</div>
          <Card pad>
            <TimelineList events={events} onOpen={openEntry} plant />
          </Card>
        </div>
      ))}
      <EntrySheet owner={id} event={open} onClose={() => setOpen(null)} />
    </section>
  );
}

const asHarvest = (e: TimelineEvent): Harvest => {
  const d = e.data as Record<string, unknown>;
  return {
    id: e.id.split(":")[1]!,
    time: e.time,
    count: (d.count as number | null) ?? null,
    weight_g: (d.weight_g as number | null) ?? null,
    fruits_g: (d.fruits_g as number[] | null) ?? null,
    quality: (d.quality as number | null) ?? null,
    note: (d.note as string | null) ?? null,
    record: d.record === true,
    // The timeline carries the value but not where it came from: a stand-in until the harvest list loads.
    value_minor: (d.value_minor as number | null) ?? null,
    value_from: null,
    override_minor: null,
  };
};

/** One entry: its details, Edit (harvests and notes) and Delete entry with Undo. */
export function EntrySheet({
  owner,
  event,
  onClose,
}: {
  /** The plant, or the seed batch whose note this is (a batch has only notes). */
  owner: NoteOwner;
  event: TimelineEvent | null;
  onClose: () => void;
}) {
  const plantId = typeof owner === "string" ? owner : "";
  const del = useSingleFlight(useDeleteEntry(owner));
  // Cached by the page: the plant's own logs say its name.
  const plant = usePlant(plantId);
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<"harvest" | "journal" | "usage" | null>(null);
  const harvests = useHarvests(plantId);
  const ref = event ? entryRef(event) : null;
  const fruits = event?.kind === "harvest" ? ((event.data as { fruits_g?: number[] | null }).fruits_g ?? null) : null;
  const close = () => {
    setEditing(null);
    onClose();
  };

  const remove = () => {
    if (!event || !ref) return;
    const gone = event;
    const note = gone.kind === "journal";
    del.mutate(ref, {
      onSuccess: () => {
        close();
        toast.show(note ? strings.plant.toasts.noteDeleted : strings.plant.toasts.deleted, async () => {
          const shelf = qc
            .getQueriesData<ProductView[]>({ queryKey: ["products", "list"] })
            .flatMap(([, data]) => data ?? []);
          const onShelf = (pid: string) => {
            const p = shelf.find((x) => x.id === pid);
            return !p || p.archived_at === null;
          };
          const result = await recreateEntry(owner, gone, onShelf);
          refreshOwner(qc, owner);
          if (gone.kind === "treatment") invalidateUses(qc);
          const dropped = (result as { usesDropped?: boolean } | undefined)?.usesDropped;
          const back = note ? strings.plant.toasts.noteRestored : strings.plant.toasts.restored;
          toast.show(dropped ? strings.plant.toasts.restoredWithoutUses : back);
        });
      },
    });
  };

  if (event && editing === "harvest") {
    // The plant's own harvest (its value, and the grower's own figure). The form waits while it loads, so it starts
    // from the real figures once and nothing typed is lost; if the list can't load (or waits for a connection), the
    // timeline's copy stands in.
    if (harvests.isLoading)
      return (
        <Sheet open title={eventText(event)} onClose={close}>
          <Skeleton kind="rows" rows={3} />
        </Sheet>
      );
    const hid = event.id.split(":")[1];
    const full = harvests.data?.harvests.find((h) => h.id === hid);
    return (
      <HarvestSheet
        open
        plantId={plantId}
        plantName={eventText(event)}
        edit={full ?? asHarvest(event)}
        onClose={close}
      />
    );
  }
  if (event && editing === "usage")
    return (
      <UsageSheet
        {...usageOf(event, { type: "plant", id: plantId })}
        place={(event.data as { scope_name?: string }).scope_name ?? plant.data?.name ?? ""}
        when={relTime(event.time)}
        onClose={close}
      />
    );
  if (event?.kind === "health_score" && ref) {
    const day = todayIn(undefined, new Date(event.time));
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    const date = `${d} ${strings.dates.monthsShort[m - 1]} ${y}`;
    return (
      <Sheet
        open
        title={eventText(event)}
        sub={[plant.data?.name, date].filter(Boolean).join(" · ")}
        onClose={close}
        closeLabel={strings.actions.close}
      >
        {del.error && (
          <p className="form-error" role="alert">
            {errorText(del.error)}
          </p>
        )}
        <LooksEditForm
          key={event.id}
          plantId={plantId}
          event={event}
          onDone={close}
          deleting={del.isPending}
          remove={(saving) => (
            <button type="button" className="button-danger" disabled={saving || del.isPending} onClick={remove}>
              {strings.history.delete}
            </button>
          )}
        />
      </Sheet>
    );
  }
  return (
    <Sheet
      open={event !== null}
      title={
        event
          ? event.kind === "photo"
            ? strings.photo.viewerTitle
            : event.kind === "journal"
              ? strings.plant.noteTitle
              : eventText(event)
          : ""
      }
      sub={event ? relTime(event.time) : undefined}
      onClose={close}
      closeLabel={editing ? strings.actions.cancel : strings.actions.close}
    >
      {event?.kind === "photo" && (
        <PhotoViewer
          key={event.id}
          id={(event.data as { photo_id: string }).photo_id}
          src={(event.data as { full_url: string }).full_url}
          caption={(event.data as { caption: string | null }).caption}
          onDone={close}
        />
      )}
      {event && editing === "journal" && <JournalEdit owner={owner} event={event} onDone={close} />}
      {event && editing === null && (
        <>
          {event.kind === "journal" && typeof (event.data as { text?: unknown }).text === "string" && (
            <p className="entry-full-text">{(event.data as { text: string }).text}</p>
          )}
          {fruits && fruits.length > 0 && (
            <div>
              <div className="field-label">
                {strings.history.fruitsLine(
                  fruits.length,
                  Math.round(fruits.reduce((a, b) => a + b, 0)),
                  Math.round(fruits.reduce((a, b) => a + b, 0) / fruits.length),
                )}
              </div>
              <div className="fruit-chips">
                {fruits.map((g, i) => (
                  <span key={i} className={`chip-pill tabular${g === Math.max(...fruits) ? " chip-strong" : ""}`}>
                    {g} g
                  </span>
                ))}
              </div>
              {(event.data as { record?: boolean }).record && (
                <p className="muted small">{strings.history.recordHint}</p>
              )}
            </div>
          )}
          {event.kind === "maintenance" && (
            <button type="button" className="button-soft" onClick={() => setEditing("usage")}>
              {strings.gear.used.title}
            </button>
          )}
          {(event.kind === "harvest" || event.kind === "journal") && (
            <button
              type="button"
              className="button-soft"
              onClick={() => setEditing(event.kind as "harvest" | "journal")}
            >
              {strings.history.edit}
            </button>
          )}
          {!ref && event.kind !== "photo" && event.kind !== "maintenance" && (
            <p className="muted entry-hint">{strings.history.noEntryActions}</p>
          )}
          {ref && (
            <>
              {del.error && (
                <p className="form-error" role="alert">
                  {errorText(del.error)}
                </p>
              )}
              <div className="entry-foot">
                <p className="muted small">
                  {event.kind === "journal" ? strings.history.deleteNoteHint : strings.history.deleteHint}
                </p>
                <button type="button" className="button-danger" disabled={del.isPending} onClick={remove}>
                  {event.kind === "journal" ? strings.history.deleteNote : strings.history.delete}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

function JournalEdit({ owner, event, onDone }: { owner: NoteOwner; event: TimelineEvent; onDone: () => void }) {
  const patch = usePatchJournal(owner, event.id.split(":")[1]!);
  const [text, setText] = useState((event.data as { text: string }).text);
  return (
    <>
      <TextArea label={strings.plant.noteTitle} rows={6} value={text} onChange={setText} />
      {patch.error && (
        <p className="form-error" role="alert">
          {errorText(patch.error)}
        </p>
      )}
      <button
        type="button"
        className="button-main"
        disabled={!text.trim() || patch.isPending}
        onClick={() => patch.mutate({ text: text.trim() }, { onSuccess: onDone })}
      >
        {strings.plant.noteSave}
      </button>
    </>
  );
}
