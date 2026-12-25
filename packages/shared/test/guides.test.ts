import { describe, expect, it } from "vitest";
import { GUIDE_BODY_MAX, guidePhotoIds } from "../src/guides.js";

const A = "11111111-1111-4111-8111-11111111111a";
const B = "22222222-2222-4222-8222-22222222222b";

describe("a guide's photos", () => {
  it("are listed once each, in the text's order, whatever the caption holds", () => {
    const body = `![leaf [old]](photo:${B})\ntext ![](photo:${A.toUpperCase()}) ![again](photo:${B})`;
    expect(guidePhotoIds(body)).toEqual([B, A]);
    expect(guidePhotoIds(`photo:${A} ![x](https://example.com/a.jpg) ![x](photo:nope)`)).toEqual([]);
  });

  it("are found quickly in the longest text of unfinished pictures", () => {
    const start = performance.now();
    expect(guidePhotoIds("![".repeat(GUIDE_BODY_MAX / 2))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
