import type { CameraInfo } from "@rhizel/shared";
import type { Executor } from "../db/client.js";

/**
 * How equipment of kind camera is doing, from a module this one must not import (gear code is reachable from the
 * safety side, and nothing there may read a camera: spec 07 section 1). Without the hook no camera has a state.
 */
export type CameraHook = {
  /** Each of these cameras that has a picture address. */
  infos(db: Executor, ids: string[]): Promise<Map<string, CameraInfo>>;
  /** Drops the pictures held of a camera that was retired or deleted. */
  forget(id: string): void;
};

let hook: CameraHook | null = null;

/** Idempotent: registering again replaces it. */
export function registerCameraHook(h: CameraHook): void {
  hook = h;
}

export const cameraInfosOf = (db: Executor, ids: string[]) =>
  hook && ids.length ? hook.infos(db, ids) : Promise.resolve(new Map<string, CameraInfo>());
export const forgetCamera = (id: string): void => hook?.forget(id);
