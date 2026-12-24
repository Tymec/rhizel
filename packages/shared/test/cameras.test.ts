import { describe, expect, it } from "vitest";
import {
  CAMERA_OPTION_DEFAULTS,
  CameraOptionsSchema,
  CameraPatchSchema,
  estimateTimelapse,
  SettingsSchema,
  TIMELAPSE_PICTURE_BYTES,
} from "../src/index.js";

const patch = (p: object) => CameraPatchSchema.safeParse(p);

describe("camera options", () => {
  it("the defaults are valid, and custom values are held to their limits", () => {
    expect(CameraOptionsSchema.parse(CAMERA_OPTION_DEFAULTS)).toEqual(CAMERA_OPTION_DEFAULTS);
    for (const [key, min, max] of [
      ["show_every_s", 2, 3600],
      ["timelapse_every_min", 10, 1440],
      ["keep_days", 1, 3650],
    ] as const)
      expect([min, max, min - 1, max + 1, min + 0.5].map((v) => patch({ [key]: v }).success)).toEqual([
        true,
        true,
        false,
        false,
        false,
      ]);
    expect([patch({}).success, patch({ url: "http://a/" }).success]).toEqual([false, false]);
  });

  it("a page link is a web address without a login, and can be taken away", () => {
    const link = (v: unknown) => patch({ timelapse_link: v });
    expect(link(" https://cam.lan/films#today ").data).toEqual({ timelapse_link: "https://cam.lan/films#today" });
    expect(link(null).data).toEqual({ timelapse_link: null });
    for (const bad of [
      "",
      "cam.lan",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "ftp://cam.lan/",
      "http://me:pw@cam.lan/",
      "http://@cam.lan/",
      `http://cam.lan/${"a".repeat(2000)}`,
    ])
      expect([bad, link(bad).success]).toEqual([bad, false]);
  });

  it("the storage limit is 100 MB to 1 TB", () => {
    const { camera_storage_mb: mb } = SettingsSchema.shape;
    expect([99, 100, 1024 * 1024, 1024 * 1024 + 1].map((v) => mb.safeParse(v).success)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});

describe("estimateTimelapse", () => {
  const o = { timelapse_every_min: 60, keep_days: 90, then_daily: true, light_hours: 12 };
  it("counts the pictures of the days kept, and what each day adds after", () => {
    expect(estimateTimelapse({ ...o, picture_bytes: 1000 })).toEqual({
      pictures_a_day: 12,
      pictures: 1080,
      bytes: 1_080_000,
      bytes_a_day_after: 1000,
    });
    expect(estimateTimelapse({ ...o, then_daily: false }).bytes_a_day_after).toBe(0);
    expect(estimateTimelapse(o).bytes).toBe(1080 * TIMELAPSE_PICTURE_BYTES);
  });
  it("once a day is one, a light never on is none, and odd input stays sensible", () => {
    expect(estimateTimelapse({ ...o, timelapse_every_min: 1440 }).pictures_a_day).toBe(1);
    expect(estimateTimelapse({ ...o, light_hours: 0 })).toMatchObject({ pictures: 0, bytes: 0, bytes_a_day_after: 0 });
    expect(estimateTimelapse({ ...o, light_hours: 99, timelapse_every_min: 10 }).pictures_a_day).toBe(144);
  });
});
