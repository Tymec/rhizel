import { expect, test } from "vitest";
import { hashPassword, verifyPassword } from "../src/auth/password.js";

test("hashes with argon2id and verifies", async () => {
  const h = await hashPassword("pw");
  expect(h).toMatch(/^\$argon2id\$/);
  expect(await verifyPassword(h, "pw")).toBe(true);
  expect(await verifyPassword(h, "nope")).toBe(false);
});

test("a malformed hash never verifies", async () => {
  expect(await verifyPassword("not-a-hash", "pw")).toBe(false);
});
