import type {
  Layout,
  LeakTestInput,
  Location,
  LocationInput,
  PasswordChange,
  PasswordRecover,
  PlantIconName,
  PlantInput,
  PlantQuery,
  PlantView,
  Rack,
  SpeciesInput,
  SpeciesView,
  SystemInput,
  SystemPatch,
  SystemView,
  VesselView,
} from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { clearPersistedCache } from "../offline/persist";
import { resumeAfterLogin } from "../offline/sender";
import { apiFetch, qs } from "./client";

export type { SpeciesView } from "@rhizel/shared";

export const keys = {
  me: ["me"] as const,
  locations: ["locations"] as const,
  location: (id: string) => ["locations", id] as const,
  racks: (locationId?: string) => ["racks", locationId ?? "all"] as const,
  systems: (q: { location_id?: string } = {}) => ["systems", "list", q] as const,
  system: (id: string) => ["systems", "one", id] as const,
  speciesList: ["species"] as const,
  plants: (q: PlantQuery = {}) => ["plants", "list", q] as const,
  plant: (id: string) => ["plants", "one", id] as const,
  vessels: (q: { location_id?: string; include_archived?: string } = {}) => ["vessels", "list", q] as const,
  species: (id: string) => ["species", id] as const,
};

// -------------------------------------------------------------------------------- auth

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: () => apiFetch<{ authenticated: true }>("/api/auth/me") });
}

/** What follows once this browser has got a login. */
function useLoggedIn() {
  const qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ queryKey: keys.me });
    // Changes that waited for this login go out now.
    void resumeAfterLogin(qc);
  };
}

export function useLogin() {
  const onSuccess = useLoggedIn();
  return useMutation({
    mutationFn: (password: string) => apiFetch<void>("/api/auth/login", { method: "POST", json: { password } }),
    onSuccess,
  });
}

/** Forgot password?: the one-time code sets a new password and logs this browser in. */
export function useRecover() {
  const onSuccess = useLoggedIn();
  return useMutation({
    mutationFn: (json: PasswordRecover) => apiFetch<void>("/api/auth/recover", { method: "POST", json }),
    onSuccess,
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (json: PasswordChange) => apiFetch<void>("/api/auth/password", { method: "POST", json }),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>("/api/auth/logout", { method: "POST" }),
    onSuccess: async () => {
      qc.clear();
      await clearPersistedCache();
    },
  });
}

// -------------------------------------------------------------------------------- places

export function useLocations() {
  return useQuery({ queryKey: keys.locations, queryFn: () => apiFetch<Location[]>("/api/locations") });
}

export function useLocation(id: string) {
  return useQuery({
    queryKey: keys.location(id),
    queryFn: () => apiFetch<Location>(`/api/locations/${id}`),
    enabled: id !== "",
  });
}

export function useCreateLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string }) => apiFetch<Location>("/api/locations", { method: "POST", json: body }),
    // Optimistic (UI design §11.4): the room shows at once and goes again if the server refuses.
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: keys.locations });
      const before = qc.getQueryData<Location[]>(keys.locations);
      const pending = {
        id: `pending:${body.name}`,
        name: body.name,
        sort: Number.MAX_SAFE_INTEGER,
        notes: null,
        created_at: new Date().toISOString(),
      } as Location;
      qc.setQueryData<Location[]>(keys.locations, (old) => [...(old ?? []), pending]);
      return { before };
    },
    onError: (_e, _b, ctx) => qc.setQueryData(keys.locations, ctx?.before),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.locations }),
  });
}

export function usePatchLocation(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<LocationInput>) =>
      apiFetch<Location>(`/api/locations/${id}`, { method: "PATCH", json: body }),
    onSuccess: (room) => {
      qc.setQueryData(keys.location(id), room);
      void qc.invalidateQueries({ queryKey: keys.locations });
    },
  });
}

export function useDeleteLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/api/locations/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.locations }),
  });
}

export function useRacks(locationId: string | undefined) {
  return useQuery({
    queryKey: keys.racks(locationId),
    queryFn: () => apiFetch<Rack[]>(`/api/racks${qs({ location_id: locationId })}`),
    enabled: locationId !== undefined && locationId !== "",
  });
}

export function useCreateRack() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { location_id: string; name: string }) =>
      apiFetch<Rack>("/api/racks", { method: "POST", json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["racks"] }),
  });
}

export function useSystems(q: { location_id?: string } = {}) {
  return useQuery({ queryKey: keys.systems(q), queryFn: () => apiFetch<SystemView[]>(`/api/systems${qs(q)}`) });
}

export function useSystem(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.system(id),
    queryFn: () => apiFetch<SystemView>(`/api/systems/${id}`),
    enabled: enabled && id !== "",
  });
}

/** Every system mutation returns the fresh SystemView: store it and refresh the lists. */
function useSystemMutation<A>(fn: (arg: A) => Promise<SystemView>, { uses = false } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (view) => {
      qc.setQueryData(keys.system(view.id), view);
      void qc.invalidateQueries({ queryKey: ["systems", "list"] });
      for (const k of ["areas", "equipment", "affects", "plants"]) void qc.invalidateQueries({ queryKey: [k] });
      void qc.invalidateQueries({ queryKey: ["gallery"] }); // a rename shows under its photos
      if (uses) invalidateUses(qc);
    },
  });
}

/** A new system can carry what it was set up with. */
export const useCreateSystem = () =>
  useSystemMutation((body: SystemInput) => apiFetch<SystemView>("/api/systems", { method: "POST", json: body }), {
    uses: true,
  });

export const usePatchSystem = (id: string) =>
  useSystemMutation((body: SystemPatch) => apiFetch<SystemView>(`/api/systems/${id}`, { method: "PATCH", json: body }));

export const useChangeLayout = (id: string) =>
  useSystemMutation((layout: Layout) =>
    apiFetch<SystemView>(`/api/systems/${id}/layout`, { method: "PUT", json: { layout } }),
  );

export const useLeakTest = (id: string) =>
  useSystemMutation((body: LeakTestInput) =>
    apiFetch<SystemView>(`/api/systems/${id}/leak-test`, { method: "POST", json: body }),
  );

export const useRetireSystem = (id: string) =>
  useSystemMutation(() => apiFetch<SystemView>(`/api/systems/${id}/retire`, { method: "POST" }));

// -------------------------------------------------------------------------------- plants

export function usePlants(q: PlantQuery = {}, enabled = true) {
  return useQuery({ queryKey: keys.plants(q), queryFn: () => apiFetch<PlantView[]>(`/api/plants${qs(q)}`), enabled });
}

export function useVessels(q: { location_id?: string; include_archived?: string } = {}) {
  return useQuery({
    queryKey: keys.vessels(q),
    queryFn: () => apiFetch<VesselView[]>(`/api/vessels${qs(q)}`),
    // Archived ones included keeps the list on screen so the page doesn't collapse and jump. Another room never does:
    // its vessels would show (and be pickable) under the new room until the fetch lands.
    placeholderData: (prev, prevQuery) =>
      (prevQuery?.queryKey[2] as { location_id?: string } | undefined)?.location_id === q.location_id
        ? prev
        : undefined,
  });
}

/** A write that can carry uses (a care log, a treatment, a new system, a sowing): % left, the last-used lists and the money. */
export function invalidateUses(qc: ReturnType<typeof useQueryClient>) {
  for (const k of ["products", "uses", "costs"]) void qc.invalidateQueries({ queryKey: [k] });
}

/** After anything that moves plants: lists of plants, vessels (counts) and systems change, and where the money lands. */
export function invalidatePlaces(qc: ReturnType<typeof useQueryClient>) {
  // The Gallery shows each photo under its owner's name, and a plant put back in its batch takes its photos along.
  for (const k of ["plants", "vessels", "systems", "costs", "areas", "equipment", "affects", "gallery", "welcome"])
    void qc.invalidateQueries({ queryKey: [k] });
}

export function useCreatePlant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PlantInput) => apiFetch<PlantView>("/api/plants", { method: "POST", json: input }),
    onSuccess: () => invalidatePlaces(qc),
    // A plant can be a got wish; a refused one (already got elsewhere) changed the wish too.
    onSettled: () => void qc.invalidateQueries({ queryKey: ["wishes"] }),
  });
}

/** Species id → type icon, for plant thumbnails (photos win where there are any). */
export function useSpeciesIcons(): (speciesId: string) => PlantIconName {
  const list = useSpeciesList();
  // Stable while the species list is unchanged, so memoised consumers (the Move picker) don't recompute.
  return useMemo(() => {
    const map = new Map(list.data?.map((s) => [s.id, s.icon]));
    return (id: string) => map.get(id) ?? "seedling";
  }, [list.data]);
}

export function useSpeciesList() {
  return useQuery({ queryKey: keys.speciesList, queryFn: () => apiFetch<SpeciesView[]>("/api/species") });
}

export function useSpecies(id: string) {
  return useQuery({
    queryKey: keys.species(id),
    queryFn: () => apiFetch<SpeciesView>(`/api/species/${id}`),
    enabled: id !== "",
  });
}

export function useSaveSpecies(existingId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SpeciesInput) =>
      existingId
        ? apiFetch<SpeciesView>(`/api/species/${existingId}`, { method: "PUT", json: body })
        : apiFetch<SpeciesView>("/api/species", { method: "POST", json: body }),
    onSuccess: (view) => {
      qc.setQueryData(keys.species(view.id), view);
      // In the cached list right away: a page the save navigates to (the new-species detour) checks it at once.
      qc.setQueryData<SpeciesView[]>(
        keys.speciesList,
        (list) =>
          list &&
          (list.some((s) => s.id === view.id) ? list.map((s) => (s.id === view.id ? view : s)) : [...list, view]),
      );
      void qc.invalidateQueries({ queryKey: keys.speciesList });
      // "After sprouting" decides whether its trays get a reminder.
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}
