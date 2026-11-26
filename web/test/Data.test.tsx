import type { BackupManifest, BackupStatus, RestoreReport } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Settings } from "../src/pages/Settings";
import { httpError, mockApi, renderAt } from "./render";

const NOW = new Date("2026-11-25T10:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const files = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    name: `rhizel-202611${String(25 - i).padStart(2, "0")}-0330.tar.gz`,
    bytes: 48 * 1024 * 1024,
    created_at: `2026-11-${String(25 - i).padStart(2, "0")}T03:30:05Z`,
  }));
const status = (over: Partial<BackupStatus> = {}): BackupStatus => ({
  dir: "/data/backups",
  time: "03:30",
  keep: 14,
  last: { at: "2026-11-25T03:30:00Z", ok: true, file: "rhizel-20261125-0330.tar.gz", bytes: 48 * 1024 * 1024 },
  running: false,
  files: files(5),
  empty: false,
  ...over,
});
const settings = { timezone: "UTC", backup_time: "03:30", backup_keep: 14 };
const manifest: BackupManifest = {
  app: "rhizel",
  format: 1,
  version: "0.1.0",
  commit: "abc1234",
  migration: 12,
  created_at: "2026-11-24T03:30:00Z",
  counts: {
    rooms: 4,
    systems: 9,
    plants: 312,
    seed_batches: 18,
    journal: 146,
    photos: 1204,
    readings: 2310,
    maintenance: 5872,
  },
  missing_photos: [],
};
const open = () => renderAt(<Settings section="data" />, { path: "/settings/data", url: "/settings/data" });

describe("Settings › Data", () => {
  it("shows the last backup, the schedule and the newest files", async () => {
    mockApi({ "GET /api/backups": status(), "GET /api/settings": settings });
    open();
    expect(await screen.findByText("Last backup today 03:30")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Backups" })).getByText("48 MB")).toBeInTheDocument();
    expect(screen.getByText("/data/backups")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Every day at" })).toHaveValue("03:30");
    const list = screen.getByRole("list", { name: "Backups in the folder" });
    expect(within(list).getAllByRole("link")).toHaveLength(3);
    expect(within(list).getByRole("link", { name: "Download backup from yesterday 03:30" })).toHaveAttribute(
      "href",
      "/api/backups/rhizel-20261124-0330.tar.gz",
    );
    await userEvent.click(screen.getByRole("button", { name: "All 5 backups" }));
    expect(within(list).getAllByRole("link")).toHaveLength(5);
    expect(screen.getByText(/Restoring works on an empty Rhizel/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose a backup file" })).not.toBeInTheDocument();
  });

  it("a failed backup says why", async () => {
    mockApi({
      "GET /api/backups": status({
        last: {
          at: "2026-11-25T03:30:00Z",
          ok: false,
          error: "The backup folder /data/backups doesn't exist. Mount a volume there.",
        },
        files: [],
      }),
      "GET /api/settings": settings,
    });
    open();
    expect(await screen.findByText("Last backup failed")).toBeInTheDocument();
    expect(
      screen.getByText("The backup folder /data/backups doesn't exist. Mount a volume there."),
    ).toBeInTheDocument();
  });

  it("off is said plainly", async () => {
    mockApi({
      "GET /api/backups": status({ time: null, last: null, files: [] }),
      "GET /api/settings": { ...settings, backup_time: null },
    });
    open();
    expect(await screen.findByText("No backup yet")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Daily backup" })).toHaveAttribute("aria-checked", "false");
  });

  it("back up now makes one and shows it", async () => {
    let made = false;
    const calls = mockApi({
      "GET /api/backups": () => status(made ? {} : { last: null, files: [] }),
      "GET /api/settings": settings,
      "POST /api/backups": () => {
        made = true;
        return status().last;
      },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Back up now" }));
    expect(await screen.findByText("Last backup today 03:30")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/backups")).toBe(true);
  });

  it("an empty Rhizel restores from a file after a look at what's inside", async () => {
    const report: RestoreReport = {
      from: manifest,
      counts: manifest.counts,
      // Feedback screenshots aren't grower photos: they're left out of the count.
      missing_photos: ["2026/11/a.jpg", "feedback/0b6c1f2e-5d8a-4c1e-9f0a-1b2c3d4e5f60.png"],
      set_up_again: ["channels", "push", "heartbeat", "keys"],
    };
    const calls = mockApi({
      "GET /api/backups": status({ empty: true, files: [], last: null }),
      "GET /api/settings": settings,
      "POST /api/restore/preview": { manifest, upload: "9b1f6c2e-5d8a-4c1e-9f0a-1b2c3d4e5f60" },
      "POST /api/restore": report,
    });
    open();
    const input = await screen.findByLabelText("Choose a backup file");
    await userEvent.upload(input, new File(["x"], "rhizel-20261124-0330.tar.gz", { type: "application/gzip" }));
    const sheet = await screen.findByRole("dialog", { name: "Restore this backup?" });
    expect(within(sheet).getByText("Made yesterday 03:30 by Rhizel 0.1.0")).toBeInTheDocument();
    expect(within(sheet).getByText("312")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Restore" }));
    expect(await screen.findByRole("heading", { name: "Restored" })).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/api/restore")?.body).toEqual({
      upload: "9b1f6c2e-5d8a-4c1e-9f0a-1b2c3d4e5f60",
    });
    expect(screen.getByText(/1 photo was already missing/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Notification channels" })).toHaveAttribute(
      "href",
      "/settings/notifications",
    );
    expect(screen.getByRole("link", { name: "Assistant keys" })).toHaveAttribute("href", "/settings/assistants");
  });

  it("says nothing about missing photos when only feedback screenshots were missing", async () => {
    const id = "0b6c1f2e-5d8a-4c1e-9f0a-1b2c3d4e5f60";
    const report: RestoreReport = {
      from: manifest,
      counts: manifest.counts,
      missing_photos: [`feedback/${id}.png`, `feedback/${id}.thumb.webp`],
      set_up_again: [],
    };
    mockApi({
      "GET /api/backups": status({ empty: true }),
      "GET /api/settings": settings,
      "POST /api/restore/preview": { manifest },
      "POST /api/restore": report,
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Restore the backup from yesterday 03:30" }));
    const sheet = await screen.findByRole("dialog", { name: "Restore this backup?" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Restore" }));
    expect(await screen.findByRole("heading", { name: "Restored" })).toBeInTheDocument();
    expect(screen.queryByText(/already missing/)).not.toBeInTheDocument();
  });

  it("an empty Rhizel can restore one already in the folder", async () => {
    const calls = mockApi({
      "GET /api/backups": status({ empty: true }),
      "GET /api/settings": settings,
      "POST /api/restore/preview": { manifest },
      "POST /api/restore": httpError(503, "Restoring a backup, try again in a minute", "busy"),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Restore the backup from yesterday 03:30" }));
    expect(calls.find((c) => c.path === "/api/restore/preview")?.body).toEqual({ file: "rhizel-20261124-0330.tar.gz" });
    const sheet = await screen.findByRole("dialog", { name: "Restore this backup?" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Restore" }));
    expect(await within(sheet).findByText("Restoring a backup, try again in a minute")).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.find((c) => c.path === "/api/restore")?.body).toEqual({ file: "rhizel-20261124-0330.tar.gz" }),
    );
  });
});

describe("Today on a fresh Rhizel", () => {
  it("points to restoring only while the Rhizel is empty", async () => {
    const { RestoreHint } = await import("../src/components/RestoreHint");
    mockApi({ "GET /api/backups": status({ empty: true }) });
    renderAt(<RestoreHint />, { path: "/", url: "/" });
    expect(await screen.findByRole("link", { name: "Settings › Data" })).toHaveAttribute("href", "/settings/data");
  });
  it("says nothing once there's data", async () => {
    const { RestoreHint } = await import("../src/components/RestoreHint");
    const calls = mockApi({ "GET /api/backups": status() });
    renderAt(<RestoreHint />, { path: "/", url: "/" });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
