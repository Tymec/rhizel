import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { setMedia } from "./media";

beforeEach(() => setMedia({}));
afterEach(() => cleanup());
