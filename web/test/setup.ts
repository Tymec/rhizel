import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { reportReachable } from "../src/offline/online";
import { setMedia } from "./media";

beforeEach(() => setMedia({}));
afterEach(() => {
  cleanup();
  // One test's unreachable server must not leave the next one offline.
  reportReachable();
});
