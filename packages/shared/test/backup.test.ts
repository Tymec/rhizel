import { describe, expect, it } from "vitest";
import {
  ACTIVITY_ACTIONS,
  BACKUP_FILE_RE,
  BACKUP_SETTING_KEYS,
  BackupManifestSchema,
  backupFileName,
  SETTINGS_DEFAULTS,
  SettingsPatchSchema,
  SettingsSchema,
} from "../src/index.js";

const manifest = {
  app: "rhizel",
  format: 1,
  version: "dev",
  commit: null,
  migration: 12,
  created_at: "2026-11-25T02:30:00.000Z",
  counts: { plants: 3 },
  missing_photos: [],
};

describe("backup file", () => {
  it("is named after the local time in the Settings timezone", () => {
    expect(backupFileName(new Date("2026-11-25T02:30:00Z"), "Europe/Warsaw")).toBe("rhizel-20261125-0330.tar.gz");
  });
  it("only plain backup names match", () => {
    expect(BACKUP_FILE_RE.test("rhizel-20261125-0330.tar.gz")).toBe(true);
    expect(BACKUP_FILE_RE.test("../rhizel-20261125-0330.tar.gz")).toBe(false);
    expect(BACKUP_FILE_RE.test(".rhizel-20261125-0330.tar.gz.tmp")).toBe(false);
  });
  it("the manifest accepts dev builds and refuses another format", () => {
    expect(BackupManifestSchema.parse(manifest).version).toBe("dev");
    expect(BackupManifestSchema.safeParse({ ...manifest, format: 2 }).success).toBe(false);
    expect(BackupManifestSchema.safeParse({ ...manifest, app: "other" }).success).toBe(false);
  });
});

describe("backup settings", () => {
  it("default to 03:30, keeping 14", () => {
    expect(SETTINGS_DEFAULTS).toMatchObject({ backup_time: "03:30", backup_keep: 14 });
  });
  it("keep is 1–90, time may be off", () => {
    expect(SettingsPatchSchema.safeParse({ backup_keep: 0 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ backup_keep: 91 }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ backup_time: null }).success).toBe(true);
  });
  it("a backup carries the grower's settings, the welcome guide's flag and the day heat is recorded since", () => {
    expect([...BACKUP_SETTING_KEYS].sort()).toEqual(
      [...Object.keys(SettingsSchema.shape), "welcome_done", "heat_since"].sort(),
    );
  });
  it("backups have activity actions", () => {
    expect(ACTIVITY_ACTIONS).toContain("backup.create");
    expect(ACTIVITY_ACTIONS).toContain("backup.restore");
  });
});
