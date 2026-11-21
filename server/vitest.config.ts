import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/setup.ts"],
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
