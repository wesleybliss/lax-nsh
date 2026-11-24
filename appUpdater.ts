//! Keeps a packaged app current. On startup and every 30 minutes (same as Zig
//! `src/app/updater.zig`), asks GitHub for the latest release via `nsh/updater`.
//! A newer one is announced; when the user accepts, it is downloaded and the
//! app restarts into it. Dev runs and the web get `null` from `checkForUpdate`.
import { openUrl, signal } from "nsh";
import {
  checkForUpdate,
  downloadUpdate,
  installAndRestart,
  type AppUpdate,
} from "nsh/updater";

/** Same interval as Zig `check_ms` (30 minutes). */
export const checkMs = 30 * 60 * 1000;

export type UpdatePhase =
  | "available"
  | "downloading"
  | "installing"
  | "failed"
  | "restart";

export type AppUpdateState = {
  phase: UpdatePhase;
  version: string;
  message: string;
};

export type UpdateCheckResult = "found" | "current" | "failed" | "unsupported";

function envFlag(name: string): boolean {
  try {
    return !!(globalThis as { process?: { env?: Record<string, string> } }).process
      ?.env?.[name];
  } catch {
    return false;
  }
}

/** Current announced update, or null when none / cleared. */
export const appUpdate = signal<AppUpdateState | null>(null);

/** Result of a user-initiated check; consumed by the toast announcer. */
export const updateCheck = signal<UpdateCheckResult | null>(null);

let pending: AppUpdate | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let checking = false;
let started = false;

function dbg(...args: unknown[]) {
  if (envFlag("LAX_DEBUG")) console.log("update:", ...args);
}

function setPhase(phase: UpdatePhase, version: string, message = "") {
  appUpdate.set({ phase, version, message });
}

/** One check. `manual`: report the outcome via `updateCheck` for a toast. */
export async function checkNow(manual = false): Promise<void> {
  if (envFlag("LAX_NO_UPDATE")) {
    if (manual) updateCheck.set("unsupported");
    return;
  }
  if (checking) return;
  checking = true;
  try {
    const found = await checkForUpdate();
    if (!found) {
      pending = null;
      // Keep a failed/available banner if the user already saw one; only clear
      // "available" when we confirm we are current.
      const cur = appUpdate();
      if (cur?.phase === "available") appUpdate.set(null);
      if (manual) updateCheck.set("current");
      dbg("up to date");
      return;
    }
    pending = found;
    setPhase("available", found.version);
    if (manual) updateCheck.set("found");
    dbg("available", found.version, "canInstall=", found.canInstall);
  } catch (err) {
    dbg("check failed", err);
    if (manual) updateCheck.set("failed");
  } finally {
    checking = false;
  }
}

/** Download and install the announced update (Zig `apply`). */
export async function applyUpdate(): Promise<void> {
  const cur = appUpdate();
  if (!cur || cur.phase === "downloading" || cur.phase === "installing" || cur.phase === "restart") {
    return;
  }
  const update = pending;
  if (!update) return;

  if (!update.canInstall) {
    try {
      await openUrl(update.url);
    } catch (err) {
      dbg("openUrl failed", err);
      setPhase("failed", update.version, "Could not open the download page");
    }
    return;
  }

  setPhase("downloading", update.version);
  try {
    await downloadUpdate();
    setPhase("installing", update.version);
    setPhase("restart", update.version);
    await installAndRestart();
  } catch (err) {
    dbg("install failed", err);
    const message =
      err instanceof Error && err.message
        ? err.message
        : "The update failed";
    setPhase("failed", update.version, message);
  }
}

/** Start the periodic checker (Zig `Updater.start`). Idempotent. */
export function startUpdater(): void {
  if (started) return;
  started = true;
  if (envFlag("LAX_NO_UPDATE")) {
    dbg("LAX_NO_UPDATE: updates are off");
    return;
  }
  void checkNow(false);
  timer = setInterval(() => {
    void checkNow(false);
  }, checkMs);
}

/** Stop the periodic checker (Zig `Updater.stop`). */
export function stopUpdater(): void {
  if (timer != null) {
    clearInterval(timer);
    timer = null;
  }
  started = false;
}

/** Toast text for a consumed `updateCheck` result (Zig `announceUpdateCheck`). */
export function updateCheckToast(result: UpdateCheckResult, version?: string): string {
  switch (result) {
    case "found":
      return version
        ? `Lax v${version} is available: click the arrow above your avatar`
        : "An update is available";
    case "current":
      return "Lax is up to date";
    case "failed":
      return "Could not check for updates";
    case "unsupported":
      return "This install of Lax does not update itself";
  }
}
