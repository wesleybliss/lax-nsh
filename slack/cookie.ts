/**
 * Chromium cookie decryption (Linux AES-128-CBC) — port of Zig
 * `src/slack/desktop/cookie.zig` + keyring lookup from `keyring.zig`.
 *
 * Key = PBKDF2-HMAC-SHA1(password, "saltysalt", 1 round, 16 bytes);
 * IV = 16 spaces; plaintext may start with SHA-256(host_key).
 */
import { readFile } from "fs/promises";
import * as path from "path";
import { run } from "process";
import { homeDir } from "../paths";

const IV = new Uint8Array(16).fill(0x20); // 16 spaces
const SALT = new TextEncoder().encode("saltysalt");

function toBytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", data.buffer as ArrayBuffer);
  return new Uint8Array(digest);
}

/** Decrypt one Chromium `encrypted_value` (`v10`/`v11` + AES-128-CBC). */
export async function decryptCookieValue(
  encrypted: Uint8Array,
  hostKey: string,
  password: string,
  rounds = 1,
): Promise<string | null> {
  if (encrypted.length < 3 + 16) return null;
  const ver = String.fromCharCode(encrypted[0]!, encrypted[1]!, encrypted[2]!);
  if (ver !== "v10" && ver !== "v11") return null;
  const ct = encrypted.slice(3);
  if (ct.length === 0 || ct.length % 16 !== 0) return null;

  try {
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      toBytes(password).buffer as ArrayBuffer,
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: SALT.buffer as ArrayBuffer, iterations: rounds, hash: "SHA-1" },
      keyMaterial,
      { name: "AES-CBC", length: 128 },
      false,
      ["decrypt"],
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-CBC", iv: IV.buffer as ArrayBuffer },
      key,
      ct.buffer.slice(ct.byteOffset, ct.byteOffset + ct.byteLength) as ArrayBuffer,
    );
    let plain = new Uint8Array(plainBuf);
    const digest = await sha256(toBytes(hostKey));
    if (plain.length >= 32) {
      let match = true;
      for (let i = 0; i < 32; i++) {
        if (plain[i] !== digest[i]) {
          match = false;
          break;
        }
      }
      if (match) plain = plain.slice(32);
    }
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

async function slackSafeStoragePassword(): Promise<string | null> {
  try {
    const out = await run(
      "secret-tool",
      ["lookup", "application", "Slack"],
      { timeoutMs: 5000 },
    );
    if ((out.code ?? 1) !== 0) return null;
    const trimmed = (out.stdout || "").replace(/\n+$/, "");
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

function candidateCookieDbs(): string[] {
  const home = homeDir();
  const roots: string[] = [];
  try {
    const xdg = (globalThis as { process?: { env?: Record<string, string> } }).process
      ?.env?.XDG_CONFIG_HOME;
    if (xdg) roots.push(path.join(xdg, "Slack"));
  } catch {
    /* ignore */
  }
  roots.push(
    path.join(home, ".config", "Slack"),
    path.join(home, ".var", "app", "com.slack.Slack", "config", "Slack"),
    path.join(home, "snap", "slack", "current", ".config", "Slack"),
  );
  const out: string[] = [];
  for (const root of roots) {
    out.push(path.join(root, "Network", "Cookies"));
    out.push(path.join(root, "Cookies"));
  }
  return out;
}

/** Decrypt `d` from a Cookies sqlite path (snapshot or live). */
export async function readDecryptedDCookieFromDb(dbPath: string): Promise<string | null> {
  const password = await slackSafeStoragePassword();
  try {
    await readFile(dbPath);
  } catch {
    return null;
  }
  try {
    const q =
      "SELECT host_key, hex(encrypted_value), value FROM cookies WHERE name='d' AND host_key LIKE '%slack%' LIMIT 8;";
    const out = await run("sqlite3", [dbPath, q], { timeoutMs: 8000 });
    if ((out.code ?? 1) !== 0 || !out.stdout) return null;
    for (const line of out.stdout.split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split("|");
      if (parts.length < 2) continue;
      const host = parts[0]!;
      const hex = (parts[1] || "").trim();
      const plainVal = parts[2] || "";
      // Keep URL-encoded form (Zig Cookie header); encode if Chromium stored plain.
      const keep = (v: string) =>
        /%[0-9A-Fa-f]{2}/.test(v) ? v : encodeURIComponent(v);
      if (plainVal.startsWith("xoxd-")) return keep(plainVal);
      if (!hex) continue;
      const enc = hexToBytes(hex);
      if (password) {
        const plain = await decryptCookieValue(enc, host, password, 1);
        if (plain && plain.startsWith("xoxd-")) return keep(plain);
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Read and decrypt the Slack `d` cookie via sqlite3 CLI + AES-128-CBC.
 * Returns null when missing, locked, or decrypt fails.
 */
export async function readDecryptedDCookie(): Promise<string | null> {
  for (const db of candidateCookieDbs()) {
    const got = await readDecryptedDCookieFromDb(db);
    if (got) return got;
  }
  return null;
}
