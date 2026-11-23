/**
 * Auto-extraction of the session from the local Slack desktop app —
 * port of Zig `src/slack/desktop/root.zig`.
 *
 * Copies LevelDB + Cookies into a temp snapshot (live profile is locked),
 * scans with LevelDB+snappy for `localConfig_v2`, decrypts the `d` cookie
 * (AES-128-CBC + Slack Safe Storage via secret-tool).
 */
import { mkdir, readdir, readFile } from "fs/promises";
import * as path from "path";
import { run, spawn } from "process";
import { createLaxPaths, homeDir } from "../paths";
import { readDecryptedDCookieFromDb } from "./cookie";
import {
  credentialsFromJson,
  credentialsToJson,
  normalizeCookie,
  type CredentialResult,
  type CredentialSource,
  type Credentials,
  type WorkspaceCred,
} from "./credentials";
import {
  decodeLocalStorageValue,
  LevelDbScanner,
  scanLog,
  scanTable,
} from "./leveldb";

const APP = "lax-slack-clone";
const KIND = "session";
const CONFIG_SUFFIX = "localConfig_v2";

async function secretLookup(args: string[]): Promise<string | null> {
  try {
    const out = await run("secret-tool", args, { timeoutMs: 5000 });
    if ((out.code ?? 1) !== 0) return null;
    const text = out.stdout;
    return text && text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

async function secretStore(json: string): Promise<void> {
  const child = spawn(
    "secret-tool",
    ["store", "--label=Lax Slack session", "application", APP, "kind", KIND],
    { stdin: "pipe", timeoutMs: 10000 },
  );
  return await new Promise<void>((resolve, reject) => {
    child.on("exit", (result) => {
      if (result.error) reject(new Error(result.error));
      else if ((result.code ?? 1) !== 0) reject(new Error("keyring unavailable"));
      else resolve();
    });
    child.write(json);
    child.end();
  });
}

async function secretClear(): Promise<void> {
  try {
    await run("secret-tool", ["clear", "application", APP, "kind", KIND], {
      timeoutMs: 5000,
    });
  } catch {
    /* ignore */
  }
}

/** Candidate Slack config dirs — Zig `candidateDirs` (Linux). */
export function candidateDirs(): string[] {
  const home = homeDir();
  const list: string[] = [];
  try {
    const xdg = (globalThis as { process?: { env?: Record<string, string> } }).process
      ?.env?.XDG_CONFIG_HOME;
    if (xdg) list.push(path.join(xdg, "Slack"));
  } catch {
    /* ignore */
  }
  list.push(path.join(home, ".config", "Slack"));
  list.push(path.join(home, ".var", "app", "com.slack.Slack", "config", "Slack"));
  list.push(path.join(home, "snap", "slack", "current", ".config", "Slack"));
  return list;
}

async function dirExists(p: string): Promise<boolean> {
  try {
    await readdir(p);
    return true;
  } catch {
    return false;
  }
}

function parseLocalConfig(text: string): WorkspaceCred[] {
  const root = JSON.parse(text) as { teams?: Record<string, unknown> };
  const teams = root.teams;
  if (!teams || typeof teams !== "object") throw new Error("format changed");
  const list: WorkspaceCred[] = [];
  for (const [teamId, raw] of Object.entries(teams)) {
    if (!raw || typeof raw !== "object") continue;
    const map = raw as Record<string, unknown>;
    const token = typeof map.token === "string" ? map.token : null;
    if (!token || !token.startsWith("xoxc-")) continue;
    list.push({
      teamId,
      name: typeof map.name === "string" ? map.name : "",
      url: (typeof map.url === "string" ? map.url : "").replace(/\/+$/, ""),
      token,
    });
  }
  if (list.length === 0) throw new Error("Not signed in");
  return list;
}

async function cpFile(src: string, dest: string): Promise<void> {
  const out = await run("cp", ["-f", src, dest], { timeoutMs: 30000 });
  if ((out.code ?? 1) !== 0) throw new Error("Locked");
}

async function rmTree(dir: string): Promise<void> {
  try {
    await run("rm", ["-rf", dir], { timeoutMs: 15000 });
  } catch {
    /* ignore */
  }
}

/**
 * Snapshot LevelDB + Cookies into cache (Zig uses XDG_RUNTIME_DIR; NSH write
 * caps keep us under ~/.cache/lax).
 */
async function createSnapshot(configDir: string): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const paths = createLaxPaths();
  await paths.ensureCacheDir();
  const snap = path.join(
    paths.cacheRoot,
    `desktop-snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  await mkdir(path.join(snap, "leveldb"), { recursive: true });
  const levelSrc = path.join(configDir, "Local Storage", "leveldb");
  const names = await readdir(levelSrc);
  for (const name of names) {
    if (name === "LOCK") continue;
    try {
      await cpFile(path.join(levelSrc, name), path.join(snap, "leveldb", name));
    } catch {
      /* skip locked/corrupt files */
    }
  }
  let cookiesCopied = false;
  for (const rel of ["Network/Cookies", "Cookies"]) {
    try {
      await cpFile(path.join(configDir, rel), path.join(snap, "Cookies"));
      cookiesCopied = true;
      break;
    } catch {
      /* try next */
    }
  }
  if (!cookiesCopied) {
    /* still try leveldb-only; cookie read will fail later */
  }
  return {
    dir: snap,
    cleanup: async () => rmTree(snap),
  };
}

async function readWorkspacesFromLevelDb(levelDir: string): Promise<WorkspaceCred[]> {
  const scanner = new LevelDbScanner(CONFIG_SUFFIX);
  const names = await readdir(levelDir);
  for (const name of names) {
    const isTable = name.endsWith(".ldb") || name.endsWith(".sst");
    const isLog = name.endsWith(".log");
    if (!isTable && !isLog) continue;
    let bytes: Uint8Array;
    try {
      bytes = await readFile(path.join(levelDir, name));
    } catch {
      continue;
    }
    try {
      if (isTable) scanTable(scanner, bytes);
      else scanLog(scanner, bytes);
    } catch {
      /* corrupt or torn file must not hide good data */
    }
  }
  const entry = scanner.take();
  if (!entry) throw new Error("Not signed in");
  const json = decodeLocalStorageValue(entry.value);
  return parseLocalConfig(json);
}

/** Fallback byte scan when LevelDB parse finds nothing (torn / unusual files). */
async function scanLevelDbFallback(levelDir: string): Promise<WorkspaceCred[]> {
  const names = await readdir(levelDir);
  const chunks: string[] = [];
  for (const name of names) {
    if (name === "LOCK") continue;
    if (!/\.(ldb|sst|log)$/.test(name)) continue;
    try {
      const buf = await readFile(path.join(levelDir, name));
      let s = "";
      for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]!);
      chunks.push(s);
    } catch {
      /* skip */
    }
  }
  const blob = chunks.join("\n");
  const marker = "localConfig_v2";
  const idx = blob.indexOf(marker);
  if (idx >= 0) {
    const brace = blob.indexOf("{", idx);
    if (brace >= 0) {
      let depth = 0;
      for (let i = brace; i < Math.min(blob.length, brace + 2_000_000); i++) {
        const c = blob[i];
        if (c === "{") depth++;
        else if (c === "}") {
          depth--;
          if (depth === 0) {
            try {
              return parseLocalConfig(blob.slice(brace, i + 1));
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  throw new Error("Not signed in");
}

async function findPlainCookie(cookiesPath: string): Promise<string | null> {
  try {
    const buf = await readFile(cookiesPath);
    let s = "";
    for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]!);
    const m = /xoxd-[A-Za-z0-9%._=-]+/.exec(s);
    if (!m) return null;
    // Prefer the URL-encoded form Zig keeps in the keyring / Cookie header.
    return /%[0-9A-Fa-f]{2}/.test(m[0]) ? m[0] : encodeURIComponent(m[0]);
  } catch {
    /* skip */
  }
  return null;
}

export class DesktopCredentialSource implements CredentialSource {
  async loadSavedSession(): Promise<CredentialResult> {
    const text = await secretLookup(["lookup", "application", APP, "kind", KIND]);
    if (!text) return { ok: false, message: "No saved session" };
    try {
      return { ok: true, credentials: credentialsFromJson(text) };
    } catch (e) {
      return { ok: false, message: String(e) };
    }
  }

  async saveSession(credentials: Credentials): Promise<void> {
    await secretStore(credentialsToJson(credentials));
  }

  async clearSession(): Promise<void> {
    await secretClear();
  }

  async extractFromDesktop(): Promise<CredentialResult> {
    let snapCleanup: (() => Promise<void>) | null = null;
    try {
      let configDir: string | null = null;
      for (const dir of candidateDirs()) {
        if (await dirExists(path.join(dir, "Local Storage", "leveldb"))) {
          configDir = dir;
          break;
        }
      }
      if (!configDir) {
        return {
          ok: false,
          message:
            "Slack desktop profile not found (tried $XDG_CONFIG_HOME/Slack, ~/.config/Slack, Flatpak, Snap). Paste a workspace URL, xoxc- token, and xoxd- cookie below.",
        };
      }

      const snap = await createSnapshot(configDir);
      snapCleanup = snap.cleanup;
      const level = path.join(snap.dir, "leveldb");
      let workspaces: WorkspaceCred[];
      try {
        workspaces = await readWorkspacesFromLevelDb(level);
      } catch {
        workspaces = await scanLevelDbFallback(level);
      }

      const cookiesPath = path.join(snap.dir, "Cookies");
      const cookie =
        (await readDecryptedDCookieFromDb(cookiesPath)) ||
        (await findPlainCookie(cookiesPath));
      if (!cookie) {
        return {
          ok: false,
          message: `Found ${workspaces.length} workspace(s) in ${configDir} but could not unlock the encrypted session cookie (need secret-tool Slack Safe Storage + sqlite3). Paste a token and d cookie (xoxd-) below.`,
        };
      }
      return {
        ok: true,
        credentials: { cookie: normalizeCookie(cookie), workspaces },
      };
    } catch (e) {
      return {
        ok: false,
        message: `${String(e)}. Paste a workspace URL, xoxc- token, and xoxd- cookie below.`,
      };
    } finally {
      if (snapCleanup) await snapCleanup();
    }
  }
}
