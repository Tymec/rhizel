import type {
  BatchView,
  BringBackInput,
  BringBackOptions,
  EndStatus,
  HarvestInput,
  HarvestList,
  HarvestPatch,
  HarvestView,
  HealthIssuePatch,
  HealthIssueView,
  HealthScoreInput,
  HealthScorePatch,
  ImportPreview,
  MoveResult,
  PlacementTarget,
  PlantPatch,
  PlantView,
  RecoveryInput,
  SpeciesStage,
  SystemView,
  TimelineEvent,
  TimelineUse,
  VesselView,
} from "@rhizel/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isQueued, type Queued, queuedNoteFor, sendOrQueue } from "../offline/queue";
import { invalidateCare } from "./careQueries";
import { ApiRequestError, apiFetch, serverNow } from "./client";
import { invalidatePlaces, invalidateUses, keys } from "./queries";

export type Harvest = HarvestView;

const pk = {
  timeline: (id: string) => [...keys.plant(id), "timeline"] as const,
  harvests: (id: string) => [...keys.plant(id), "harvests"] as const,
  issues: (id: string) => [...keys.plant(id), "issues"] as const,
};
const base = (id: string) => `/api/plants/${id}`;
/** What a note is about: a plant (its id) or a seed batch. */
export type NoteOwner = string | { batchId: string };
const noteBase = (o: NoteOwner) => (typeof o === "string" ? base(o) : `/api/seed-batches/${o.batchId}`);
/** Where the owner's notes are cached: a plant's history, or the batch's notes (under batches: kept offline). */
const noteKey = (o: NoteOwner) =>
  typeof o === "string" ? pk.timeline(o) : (["batches", "one", o.batchId, "journal"] as const);
/**
 * Everything under ["plants", "one", id] plus the lists, the money (a harvest, a move or an end changes it) and the
 * Gallery (it names each photo's plant, so a rename shows there).
 */
const refresh = (qc: QueryClient, id: string) => {
  void qc.invalidateQueries({ queryKey: keys.plant(id) });
  void qc.invalidateQueries({ queryKey: ["plants", "list"] });
  void qc.invalidateQueries({ queryKey: ["costs"] });
  void qc.invalidateQueries({ queryKey: ["gallery"] });
};
export const refreshOwner = (qc: QueryClient, owner: NoteOwner) => {
  if (typeof owner === "string") return refresh(qc, owner);
  void qc.invalidateQueries({ queryKey: ["batches"] });
  // Its seedlings' histories count these notes.
  void qc.invalidateQueries({ queryKey: ["plants"] });
  void qc.invalidateQueries({ queryKey: ["gallery"] });
};

/** A seed batch's notes, newest first. */
export const useBatchNotes = (batchId: string) =>
  useQuery({
    queryKey: noteKey({ batchId }),
    queryFn: () => apiFetch<TimelineEvent[]>(`${noteBase({ batchId })}/journal`),
    enabled: batchId !== "",
  });

export const usePlant = (id: string) =>
  useQuery({ queryKey: keys.plant(id), queryFn: () => apiFetch<PlantView>(base(id)), enabled: id !== "" });
export const useTimeline = (id: string) =>
  useQuery({ queryKey: pk.timeline(id), queryFn: () => apiFetch<TimelineEvent[]>(`${base(id)}/timeline`) });
export const useHarvests = (id: string) =>
  useQuery({
    queryKey: pk.harvests(id),
    queryFn: () => apiFetch<HarvestList>(`${base(id)}/harvests`),
    enabled: id !== "",
  });
export const useHealthIssues = (id: string) =>
  useQuery({ queryKey: pk.issues(id), queryFn: () => apiFetch<HealthIssueView[]>(`${base(id)}/health-issues`) });

/** Optimistic: a placeholder event goes into the timeline at once and is rolled back if the server refuses. */
function useLog<I, O>(id: string, path: string, method: "POST" | "PATCH", placeholder?: (input: I) => TimelineEvent) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: I) => apiFetch<O>(`${base(id)}${path}`, { method, json: input }),
    onMutate: async (input: I) => {
      if (!placeholder) return { before: undefined };
      await qc.cancelQueries({ queryKey: pk.timeline(id) });
      const before = qc.getQueryData<TimelineEvent[]>(pk.timeline(id));
      qc.setQueryData<TimelineEvent[]>(pk.timeline(id), (old) => [placeholder(input), ...(old ?? [])]);
      return { before };
    },
    onError: (_e, _i, ctx) => {
      if (ctx?.before) qc.setQueryData(pk.timeline(id), ctx.before);
    },
    onSettled: () => refresh(qc, id),
  });
}

/** Now by the server's clock (api/client). */
const now = () => serverNow().toISOString();
export const useAddHarvest = (id: string) =>
  useLog<HarvestInput, { id: string; record: boolean }>(id, "/harvests", "POST", (h) => ({
    id: "pending:harvest",
    time: h.at ?? now(),
    kind: "harvest",
    data: {
      count: h.fruits_g?.length ?? h.count ?? null,
      weight_g: h.fruits_g ? h.fruits_g.reduce((a, b) => a + b, 0) : (h.weight_g ?? null),
      fruits_g: h.fruits_g ?? null,
      record: false,
    },
  }));
/**
 * A note: sent now, or queued offline (design: offline queue). It brings its own id, so a photo added to it before
 * either syncs can name it; on the timeline it shows at once, marked "waiting to sync" while queued.
 */
export function useAddJournal(owner: NoteOwner) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (j: { text: string; at?: string }): Promise<{ id: string } & Partial<Queued>> => {
      const body = { id: crypto.randomUUID(), text: j.text, at: j.at ?? now() };
      const r = await sendOrQueue<{ id: string }>({
        path: `${noteBase(owner)}/journal`,
        body,
        label: `Note · ${j.text.length > 40 ? `${j.text.slice(0, 40)}…` : j.text}`,
        placeholder: {
          key: noteKey(owner),
          event: { id: "", time: body.at, kind: "journal", data: { text: j.text } },
        },
      });
      return isQueued(r) ? { id: body.id, queued_id: r.queued_id } : r;
    },
    onSettled: () => refreshOwner(qc, owner),
  });
}
export const useAddHealthIssue = (id: string) =>
  useLog<{ kind: string; name: string; severity: string; started_at?: string; note?: string }, { id: string }>(
    id,
    "/health-issues",
    "POST",
  );
export const useSetStage = (id: string) =>
  useLog<{ stage: SpeciesStage; at?: string }, PlantView>(id, "/stage", "POST");
/** Answer a suggested dry level: accept it as the plant's own, or not now (both stop it asking for five more waterings). */
export const useAnswerDryLevel = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answer: "accept" | "dismiss") =>
      apiFetch<PlantView>(`${base(id)}/dry-level/${answer}`, { method: "POST" }),
    onSettled: () => {
      refresh(qc, id);
      void qc.invalidateQueries({ queryKey: ["care"] });
    },
  });
};
export const usePatchPlant = (id: string) => useLog<PlantPatch, PlantView>(id, "", "PATCH");
export function usePatchJournal(owner: NoteOwner, entryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { text?: string }) =>
      apiFetch<unknown>(`${noteBase(owner)}/journal/${entryId}`, { method: "PATCH", json: input }),
    onSettled: () => refreshOwner(qc, owner),
  });
}
export const usePatchHarvest = (id: string, harvestId: string) =>
  useLog<HarvestPatch, Harvest>(id, `/harvests/${harvestId}`, "PATCH");

export const useAddHealthScore = (id: string) =>
  useLog<HealthScoreInput, { id: string }>(id, "/health-scores", "POST", (h) => ({
    id: "pending:health_score",
    time: h.at ?? now(),
    kind: "health_score",
    data: { score: h.score },
  }));
export const usePatchHealthScore = (id: string, scoreId: string) =>
  useLog<HealthScorePatch, unknown>(id, `/health-scores/${scoreId}`, "PATCH");

export function useAddTreatment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      issueId,
      ...input
    }: {
      issueId: string;
      what: string;
      at?: string;
      note?: string;
      uses?: { product_id: string; amount: number }[];
    }) => apiFetch<{ id: string }>(`${base(id)}/health-issues/${issueId}/treatments`, { method: "POST", json: input }),
    onSettled: () => {
      refresh(qc, id);
      // It can carry what was used.
      invalidateUses(qc);
    },
  });
}

export function usePatchIssue(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ issueId, ...patch }: HealthIssuePatch & { issueId: string }) =>
      apiFetch(`${base(id)}/health-issues/${issueId}`, { method: "PATCH", json: patch }),
    onSettled: () => refresh(qc, id),
  });
}

export function useResolveIssue(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) =>
      apiFetch(`${base(id)}/health-issues/${issueId}/resolve`, { method: "POST", json: {} }),
    onSettled: () => refresh(qc, id),
  });
}

/** The placement a move will produce, built from the cached systems and vessels (null when they aren't cached). */
function predictPlacement(qc: QueryClient, target: PlacementTarget | null): PlantView["placement"] | undefined {
  if (!target) return null;
  const since = new Date().toISOString();
  if (target.type === "vessel") {
    const v = qc
      .getQueriesData<VesselView[]>({ queryKey: ["vessels", "list"] })
      .flatMap(([, d]) => d ?? [])
      .find((x) => x.id === target.id);
    return v
      ? {
          type: "vessel",
          vessel_id: v.id,
          vessel_name: v.name,
          location_id: v.location_id,
          area_id: v.area_id,
          area_name: v.area_name,
          since,
        }
      : undefined;
  }
  for (const [, list] of qc.getQueriesData<SystemView[]>({ queryKey: ["systems", "list"] }))
    for (const s of list ?? []) {
      const site = s.sites.find((x) => x.id === target.id);
      if (site)
        return {
          type: "site",
          site_id: site.id,
          site_key: site.site_key,
          system_id: s.id,
          system_name: s.name,
          location_id: s.location_id,
          area_id: s.area_id,
          area_name: s.area_name,
          since,
        };
    }
  return undefined;
}

/** Optimistic (UI design §11.4): the plant's place changes at once in its page and every plants list, and snaps back if refused. */
export function useMovePlant(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (target: PlacementTarget | null) =>
      apiFetch<MoveResult>(`${base(id)}/move`, { method: "POST", json: { target } }),
    onMutate: async (target) => {
      const placement = predictPlacement(qc, target);
      if (placement === undefined) return { snapshot: [] as [readonly unknown[], unknown][] };
      await qc.cancelQueries({ queryKey: ["plants"] });
      const snapshot = qc
        .getQueriesData({ queryKey: ["plants"] })
        .filter(([key]) => key[1] === "list" || (key[1] === "one" && key[2] === id && key.length === 3));
      const before = snapshot
        .flatMap(([, d]) => (Array.isArray(d) ? (d as PlantView[]) : d ? [d as PlantView] : []))
        .find((p) => p.id === id);
      const moved = before ? { ...before, placement } : undefined;
      const newSystem = placement?.type === "site" ? placement.system_id : null;
      for (const [key, data] of snapshot) {
        if (Array.isArray(data)) {
          // A list filtered by system follows the plant: it leaves the old system's list and joins the new one's, so both lid maps change at once.
          const filter = (key[2] ?? {}) as { system_id?: string };
          let list = (data as PlantView[]).map((p) => (p.id === id && moved ? moved : p));
          if (filter.system_id) {
            list = list.filter((p) => p.id !== id || filter.system_id === newSystem);
            if (moved && filter.system_id === newSystem && !list.some((p) => p.id === id)) list = [...list, moved];
          }
          qc.setQueryData(key, list);
        } else if (data && moved) qc.setQueryData(key, moved);
      }
      return { snapshot };
    },
    onError: (_e, _t, ctx) => {
      for (const [key, data] of ctx?.snapshot ?? []) qc.setQueryData(key, data);
    },
    onSettled: () => {
      refresh(qc, id);
      invalidatePlaces(qc);
    },
  });
}

/** Moves any plant (chosen at call time) to a place, e.g. from an empty spot on a system. */
export function usePlacePlant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ plantId, target }: { plantId: string; target: PlacementTarget }) =>
      apiFetch<MoveResult>(`${base(plantId)}/move`, { method: "POST", json: { target } }),
    onSettled: (_r, _e, v) => {
      refresh(qc, v.plantId);
      invalidatePlaces(qc);
    },
  });
}

/** Settling in: start, add days, or end it now. Care status and tasks change with it, so everything refetches. */
export function useRecovery(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RecoveryInput) => apiFetch<PlantView>(`${base(id)}/recovery`, { method: "POST", json: input }),
    onSettled: () => void qc.invalidateQueries(),
  });
}

export function useEndPlant(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { status: EndStatus; reason?: string }) =>
      apiFetch<MoveResult>(`${base(id)}/end`, { method: "POST", json: input }),
    onSettled: () => {
      refresh(qc, id);
      invalidatePlaces(qc);
    },
  });
}

export const useBringBackOptions = (id: string) =>
  useQuery({
    queryKey: [...keys.plant(id), "bring-back"],
    queryFn: () => apiFetch<BringBackOptions>(`${base(id)}/bring-back`),
    // Who is in the old place can change at any time.
    staleTime: 0,
    gcTime: 0,
  });

const postBringBack = (id: string, input: BringBackInput) =>
  apiFetch<MoveResult>(`${base(id)}/bring-back`, { method: "POST", json: input });

/** Care, places, history and money all change with it, so everything refetches. */
export function useBringBack(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BringBackInput) => postBringBack(id, input),
    onSuccess: (r) => qc.setQueryData(keys.plant(id), r.plant),
    onSettled: () => void qc.invalidateQueries(),
  });
}

/** For the toast after ending: not a mutation, since the form that ended the plant is gone by then. */
export function useUndoEnd(id: string) {
  const qc = useQueryClient();
  return async () => {
    try {
      await postBringBack(id, { undo: true });
    } finally {
      void qc.invalidateQueries();
    }
  };
}

/** Undo a graduation: the plant goes back into its seed batch and is removed (the page then leaves for the batch). */
export function useUngraduate(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ batch: BatchView; plant_id: string }>(`${base(id)}/ungraduate`, { method: "POST" }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["batches"] });
      // Its care rules and tasks go with it, and a wish it was got from loses its link.
      invalidateCare(qc);
      void qc.invalidateQueries({ queryKey: ["wishes"] });
      invalidatePlaces(qc);
    },
  });
}

export function useArchiveVessel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vesselId: string) =>
      apiFetch<VesselView>(`/api/vessels/${vesselId}`, { method: "PATCH", json: { status: "archived" } }),
    onSettled: () => invalidatePlaces(qc),
  });
}

/** A deletable log entry, addressed by its timeline event. */
export type EntryRef = {
  kind: "harvest" | "journal" | "health_score" | "treatment";
  entryId: string;
  issueId?: string;
};

function entryPath(owner: NoteOwner, ref: EntryRef): string {
  switch (ref.kind) {
    case "harvest":
      return `${noteBase(owner)}/harvests/${ref.entryId}`;
    case "journal":
      return `${noteBase(owner)}/journal/${ref.entryId}`;
    case "health_score":
      return `${noteBase(owner)}/health-scores/${ref.entryId}`;
    case "treatment":
      return `${noteBase(owner)}/health-issues/${ref.issueId}/treatments/${ref.entryId}`;
  }
}

export function useDeleteEntry(owner: NoteOwner) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ref: EntryRef) => apiFetch<void>(entryPath(owner, ref), { method: "DELETE" }),
    onMutate: async (ref: EntryRef) => {
      await qc.cancelQueries({ queryKey: noteKey(owner) });
      const before = qc.getQueryData<TimelineEvent[]>(noteKey(owner));
      qc.setQueryData<TimelineEvent[]>(noteKey(owner), (old) =>
        old?.filter((e) => e.id !== `${ref.kind}:${ref.entryId}`),
      );
      return { before };
    },
    onError: (_e, _r, ctx) => {
      if (ctx?.before) qc.setQueryData(noteKey(owner), ctx.before);
    },
    onSettled: (_d, _e, ref) => {
      refreshOwner(qc, owner);
      // A treatment's uses go with it: % left goes back up.
      if (ref.kind === "treatment") invalidateUses(qc);
    },
  });
}

/** Undo for a fresh log entry: delete it and refresh the plant's data. */
export function useUndoEntry(owner: NoteOwner) {
  const qc = useQueryClient();
  return async (ref: EntryRef) => {
    await apiFetch<void>(entryPath(owner, ref), { method: "DELETE" });
    refreshOwner(qc, owner);
    if (ref.kind === "treatment") invalidateUses(qc);
  };
}

/**
 * Brings back a deleted entry from its timeline event (Undo after a delete): notes are restored, the rest re-created,
 * a treatment with what it used.
 */
export function recreateEntry(
  owner: NoteOwner,
  e: TimelineEvent,
  /** Whether a product is still on the shelf (not finished); unknown products are tried. */
  onShelf?: (productId: string) => boolean,
): Promise<unknown> | null {
  const d = e.data as Record<string, unknown>;
  const post = (path: string, json: unknown) => apiFetch(`${noteBase(owner)}${path}`, { method: "POST", json });
  switch (e.kind) {
    case "harvest":
      return post("/harvests", {
        at: e.time,
        ...(d.fruits_g
          ? { fruits_g: d.fruits_g }
          : { ...(d.count ? { count: d.count } : {}), ...(d.weight_g ? { weight_g: d.weight_g } : {}) }),
        ...(d.quality ? { quality: d.quality } : {}),
        ...(d.note ? { note: d.note } : {}),
      });
    case "journal":
      // Deleted notes are kept for a day, so Undo brings back the same entry with its photos.
      return post(`/journal/${e.id.split(":")[1]}/restore`, {});
    case "health_score":
      return post("/health-scores", { at: e.time, score: d.score });
    case "treatment": {
      const path = `/health-issues/${d.issue_id as string}/treatments`;
      const base = { at: e.time, what: d.what, ...(d.note ? { note: d.note } : {}) };
      // Products finished since then are refused by the server: only the ones still on the shelf go back.
      const uses = ((d.uses as TimelineUse[] | undefined) ?? [])
        .filter((u) => onShelf?.(u.product_id) ?? true)
        .map((u) => ({ product_id: u.product_id, amount: u.amount }));
      if (uses.length === 0) return post(path, base);
      return post(path, { ...base, uses }).catch((err: unknown) => {
        if (!(err instanceof ApiRequestError && err.status === 400 && err.code === "invalid_input")) throw err;
        // The treatment matters more than its products: bring it back without them.
        return post(path, base).then(() => ({ usesDropped: true as const }));
      });
    }
    default:
      return null;
  }
}

/** The delete reference for a timeline event, or null when that kind isn't deletable here. */
export function entryRef(e: TimelineEvent): EntryRef | null {
  const [kind, entryId] = e.id.split(":") as [string, string];
  if (kind === "harvest" || kind === "journal" || kind === "health_score") return { kind, entryId };
  if (kind === "treatment") return { kind, entryId, issueId: (e.data as { issue_id: string }).issue_id };
  return null;
}

/** Everything a photo shows up in. */
export function invalidatePhotoViews(qc: QueryClient) {
  for (const k of [
    "plants",
    "systems",
    "vessels",
    "batches",
    "equipment",
    "equipment-detail",
    "node-photos",
    "product-photos",
    "gallery",
    "guides",
  ])
    void qc.invalidateQueries({ queryKey: [k] });
}

export function useUploadPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ownerType,
      ownerId,
      file,
      caption,
    }: {
      ownerType: string;
      ownerId: string;
      file: File;
      caption: string;
    }) => {
      // A photo on a note made offline goes after that note (design: offline queue).
      return queuedNoteFor(ownerType, ownerId).then((after) =>
        sendOrQueue<{ id: string }>({
          path: "/api/photos",
          body: { owner_type: ownerType, owner_id: ownerId, ...(caption.trim() ? { caption: caption.trim() } : {}) },
          photo: file,
          label: "Photo",
          after,
        }),
      );
    },
    onSettled: () => {
      invalidatePhotoViews(qc);
    },
  });
}

/** Changes a photo's caption (null clears it). */
export function usePatchPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, caption }: { id: string; caption: string | null }) =>
      apiFetch<void>(`/api/photos/${id}`, { method: "PATCH", json: { caption } }),
    onSettled: () => {
      invalidatePhotoViews(qc);
    },
  });
}

/** Deletes a photo and its files: there is no Undo, so the viewer asks first. */
export function useDeletePhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/api/photos/${id}`, { method: "DELETE" }),
    onSettled: () => {
      invalidatePhotoViews(qc);
    },
  });
}

export function usePreviewImport() {
  return useMutation({
    mutationFn: (text: string) =>
      apiFetch<ImportPreview>("/api/plants/import/preview", { method: "POST", json: { text } }),
  });
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) =>
      apiFetch<{ created: number }>("/api/plants/import", { method: "POST", json: { text } }),
    onSuccess: () => invalidatePlaces(qc),
  });
}
