import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, constants, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import multipart from "@fastify/multipart";
import { BACKUP_FILE_RE, type BackupStatus, backupFileName } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../activity/record.js";
import { clockNow } from "../clock.js";
import { ConflictError, HttpError, NotFoundError } from "../errors.js";
import { reconcile } from "../nodes/reconcile.js";
import { getSettings } from "../settings/service.js";
import { writeBackup } from "./archive.js";
import { backupToFolder, listBackups, readLastBackup } from "./folder.js";
import { isEmpty, RESTORE_MESSAGES, readManifest, restoreBackup } from "./restore.js";

const attachment = (name: string) => `attachment; filename="${name}"`;

/** An uploaded backup waits this long for its Restore (the confirm sheet) before it's removed. */
const UPLOAD_TTL_MS = 15 * 60_000;
const FileBody = z.object({ file: z.string().regex(BACKUP_FILE_RE) });
const RestoreBody = z.union([FileBody, z.object({ upload: z.uuid() })]);

export const backupRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, config, backupLock: lock } = app;

  app.get("/api/backups", async (): Promise<BackupStatus> => {
    const prefs = await getSettings(db, config);
    return {
      dir: config.backupDir,
      time: prefs.backup_time,
      keep: prefs.backup_keep,
      last: await readLastBackup(db),
      running: lock.busy() !== null,
      files: await listBackups(config),
      empty: await isEmpty(db),
    };
  });

  app.post("/api/backups", async () => backupToFolder(db, config, lock, "now"));

  /** A fresh backup straight to the browser; nothing is kept on the server. */
  app.get("/api/backup", async (_req, reply) => {
    // Taken before any await: no window in which a restore could start after the check.
    const release = lock.take("backup");
    const now = clockNow();
    let name: string;
    try {
      name = backupFileName(now, (await getSettings(db, config)).timezone);
    } catch (err) {
      release();
      throw err;
    }
    const inner = new PassThrough();
    const out = new PassThrough();
    inner.pipe(out, { end: false });
    // A cancelled download must not leave the backup stalled on a full pipe, holding the lock.
    let finished = false;
    out.on("close", () => {
      if (!finished) inner.destroy();
    });
    // Holds the lock while streaming (no restore under a download). The response ends only after the job, lock
    // released and activity logged, so whatever the browser does next sees it finished.
    (async () => {
      try {
        await lock.deletesDone();
        const manifest = await writeBackup(db, config, inner, now);
        await record(db, { action: "backup.create", data: { how: "download", file: name, counts: manifest.counts } });
      } finally {
        release();
      }
    })().then(
      () => {
        finished = true;
        out.end();
      },
      (err: Error) => {
        app.log.warn({ err }, "backup download failed");
        out.destroy(err);
      },
    );
    return reply.type("application/gzip").header("content-disposition", attachment(name)).send(out);
  });

  app.get("/api/backups/:file", { schema: { params: z.object({ file: z.string().max(64) }) } }, async (req, reply) => {
    const { file } = req.params;
    const path = join(config.backupDir, file);
    if (!BACKUP_FILE_RE.test(file) || !(await stat(path).catch(() => null))?.isFile())
      throw new NotFoundError("No such backup");
    return reply.type("application/gzip").header("content-disposition", attachment(file)).send(createReadStream(path));
  });

  // ------------------------------------------------------------------------------------------------ restore

  await app.register(multipart, { limits: { files: 1, fields: 0 } });
  const uploads = new Map<string, { path: string; timer: NodeJS.Timeout }>();
  const forget = async (id: string) => {
    const u = uploads.get(id);
    if (!u) return;
    clearTimeout(u.timer);
    uploads.delete(id);
    await rm(u.path, { force: true });
  };
  app.addHook("onClose", async () => {
    for (const id of [...uploads.keys()]) await forget(id);
  });
  /** Uploads land next to the backups; in the photos folder (a volume too) when that folder isn't usable. */
  const uploadDir = async () =>
    access(config.backupDir, constants.W_OK).then(
      () => config.backupDir,
      () => config.photoDir,
    );
  /** Uploads nobody restored (closed sheet, restart) go after an hour, wherever they landed. */
  const sweepUploads = async () => {
    for (const dir of [config.backupDir, config.photoDir])
      for (const n of await readdir(dir).catch(() => [] as string[])) {
        if (!/^\.upload-.*\.tar\.gz$/.test(n) || [...uploads.values()].some((u) => u.path === join(dir, n))) continue;
        const st = await stat(join(dir, n)).catch(() => null);
        if (st && Date.now() - st.mtime.getTime() > UPLOAD_TTL_MS * 4) await rm(join(dir, n), { force: true });
      }
  };
  const folderFile = async (file: string) => {
    const path = join(config.backupDir, file);
    if (!(await stat(path).catch(() => null))?.isFile()) throw new NotFoundError("No such backup");
    return path;
  };
  const mustBeEmpty = async () => {
    if (!(await isEmpty(db))) throw new ConflictError(RESTORE_MESSAGES.notEmpty);
  };

  /** What a backup holds, before restoring it: an upload (kept for the restore) or one of the folder's files. */
  app.post("/api/restore/preview", async (req) => {
    await sweepUploads();
    await mustBeEmpty();
    if (!req.isMultipart()) {
      const { file } = FileBody.parse(req.body);
      return { manifest: await readManifest(await folderFile(file)) };
    }
    const id = randomUUID();
    const path = join(await uploadDir(), `.upload-${id}.tar.gz`);
    try {
      const part = await req.file({ limits: { fileSize: config.restoreMaxBytes } });
      if (!part) throw new HttpError(400, "invalid_input", "Choose a backup file.");
      await pipeline(part.file, createWriteStream(path));
      if (part.file.truncated) throw new HttpError(413, "too_large", "That file is bigger than this Rhizel accepts.");
      const manifest = await readManifest(path);
      uploads.set(id, { path, timer: setTimeout(() => void forget(id), UPLOAD_TTL_MS).unref() });
      return { manifest, upload: id };
    } catch (err) {
      await rm(path, { force: true });
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE")
        throw new HttpError(413, "too_large", "That file is bigger than this Rhizel accepts.");
      if (err instanceof HttpError || (err as NodeJS.ErrnoException).syscall) throw err;
      // The form itself was broken or cut off (busboy).
      throw new HttpError(400, "invalid_input", "The upload didn't arrive whole. Try again.");
    }
  });

  /** Restores an upload from the preview, or one of the folder's backups, into this empty Rhizel. */
  app.post("/api/restore", { schema: { body: RestoreBody } }, async (req) => {
    const body = req.body;
    const u = "file" in body ? null : uploads.get(body.upload);
    if (!("file" in body) && !u) throw new NotFoundError("That upload has expired. Choose the file again.");
    const file = "file" in body ? await folderFile(body.file) : u!.path;
    // Simulated nodes stop while the tables are replaced (a backup has none of them); they start again after.
    await app.sims.stopAll();
    try {
      return await restoreBackup(db, config, lock, file);
    } finally {
      if (!("file" in body)) await forget(body.upload);
      await afterRestore();
    }
  });

  /**
   * Node and device logins are checked at once (a new broker has none), the external connection reads the restored
   * devices, and simulated nodes start again.
   */
  async function afterRestore() {
    app.bus.emit({ type: "external_device", deviceId: null });
    try {
      if (app.nodes) await reconcile(db, app.nodes);
      await app.external.reconcileLogins();
      if ((await getSettings(db, config)).developer_mode) await app.sims.startAll();
    } catch (err) {
      app.log.warn({ err: String(err) }, "after the restore");
    }
  }
};
