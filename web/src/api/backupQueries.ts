import type { BackupManifest, BackupStatus, LastBackup, RestoreReport } from "@rhizel/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

const KEY = ["backups"];

export const useBackups = () =>
  useQuery({
    queryKey: KEY,
    queryFn: () => apiFetch<BackupStatus>("/api/backups"),
    // While one runs (the nightly one, or Back up now in another tab) check back until it's done.
    refetchInterval: (q) => (q.state.data?.running ? 3000 : false),
  });

export function useBackupNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<LastBackup>("/api/backups", { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Where a restore comes from: an uploaded file, or one of the folder's backups by name. */
export type RestoreSource = { upload: string } | { file: string };

/** Reads a backup's manifest. An upload is kept on the server for the restore that follows. */
export function usePreviewRestore() {
  return useMutation({
    mutationFn: async (from: File | { file: string }): Promise<{ manifest: BackupManifest; source: RestoreSource }> => {
      if (from instanceof File) {
        const body = new FormData();
        body.set("backup", from);
        const r = await apiFetch<{ manifest: BackupManifest; upload: string }>("/api/restore/preview", {
          method: "POST",
          body,
        });
        return { manifest: r.manifest, source: { upload: r.upload } };
      }
      const r = await apiFetch<{ manifest: BackupManifest }>("/api/restore/preview", { method: "POST", json: from });
      return { manifest: r.manifest, source: from };
    },
  });
}

export function useRestore() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (source: RestoreSource) => apiFetch<RestoreReport>("/api/restore", { method: "POST", json: source }),
    // Everything changed.
    onSuccess: () => qc.invalidateQueries(),
  });
}
