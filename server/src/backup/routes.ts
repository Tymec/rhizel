import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { BACKUP_FILE_RE, type BackupStatus, backupFileName } from "@rhizel/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../activity/record.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { getSettings } from "../settings/service.js";
import { writeBackup } from "./archive.js";
import { backupToFolder, listBackups, readLastBackup } from "./folder.js";
import { BUSY_MESSAGE } from "./lock.js";
import { isEmpty } from "./restore.js";

const attachment = (name: string) => `attachment; filename="${name}"`;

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
    const busy = lock.busy();
    if (busy) throw new ConflictError(BUSY_MESSAGE[busy]);
    const now = new Date();
    const name = backupFileName(now, (await getSettings(db, config)).timezone);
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
    lock
      .run("backup", async () => {
        const manifest = await writeBackup(db, config, inner, now);
        await record(db, { action: "backup.create", data: { how: "download", file: name, counts: manifest.counts } });
      })
      .then(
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
};
