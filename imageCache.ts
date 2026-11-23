/**
 * On-disk picture cache — port of Zig `src/app/image_cache.zig`.
 * `<cache dir>/images/<sha256(url)[0..16] hex>`; sweep files older than 30 days on put.
 */
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "fs/promises";
import * as path from "path";
import type { LaxPaths } from "./paths";

export const MAX_AGE_DAYS = 30;
const MAX_AGE_MS = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

async function sha256Hex16(url: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(url).buffer as ArrayBuffer,
  );
  const bytes = new Uint8Array(digest).subarray(0, 16);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i]!.toString(16).padStart(2, "0");
  return hex;
}

async function imagesDir(paths: LaxPaths): Promise<string> {
  const dir = path.join(paths.cacheRoot, "images");
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function imageCacheGet(
  paths: LaxPaths,
  url: string,
  limit = 8 << 20,
): Promise<Uint8Array | null> {
  try {
    const dir = await imagesDir(paths);
    const name = await sha256Hex16(url);
    const bytes = await readFile(path.join(dir, name));
    if (bytes.length > limit) return null;
    return bytes;
  } catch {
    return null;
  }
}

async function sweep(dir: string): Promise<void> {
  const now = Date.now();
  try {
    const names = await readdir(dir);
    for (const name of names) {
      try {
        const st = await stat(path.join(dir, name));
        const mtime = st.mtimeMs ?? 0;
        if (now - mtime > MAX_AGE_MS) await unlink(path.join(dir, name));
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

export async function imageCachePut(
  paths: LaxPaths,
  url: string,
  bytes: Uint8Array,
): Promise<void> {
  try {
    const dir = await imagesDir(paths);
    const name = await sha256Hex16(url);
    const dest = path.join(dir, name);
    // writeFile caps at 8 MiB in NSH; larger previews stay memory-only
    if (bytes.length > 8 << 20) return;
    const tmp = `${dest}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, dest);
    await sweep(dir);
  } catch {
    /* best effort */
  }
}
