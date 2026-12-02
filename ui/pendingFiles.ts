/**
 * Pending file attachments — port of Zig `src/ui/attachments.zig`.
 * Drop/paste paths wait as chips; upload goes with the next send.
 * Copies into `~/.cache/lax/pending` so NSH fs caps still allow read on send.
 */
import { mkdir, writeFile } from "fs/promises";
import * as path from "path";
import type { PickedFile } from "nsh";
import { run } from "process";
import type { LaxPaths } from "../paths";

/** Slack takes ten files in one message (Zig `max_files`). */
export const MAX_PENDING_FILES = 10;

export function fileUrlToPath(uri: string): string | null {
  if (!uri.startsWith("file:")) return null;
  try {
    let p = decodeURIComponent(uri.replace(/^file:\/\//, ""));
    // file:///home/... → /home/...; file://localhost/home → /home
    if (p.startsWith("localhost/")) p = p.slice("localhost".length);
    if (!p.startsWith("/")) p = `/${p}`;
    return p;
  } catch {
    return null;
  }
}

export function basename(p: string): string {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(i + 1) : p;
}

/** Copy a dropped path into the cache pending dir (readable under NSH caps). */
export async function stagePendingFile(
  paths: LaxPaths,
  srcPath: string,
): Promise<string | null> {
  try {
    await paths.ensureCacheDir();
    const dir = path.join(paths.cacheRoot, "pending");
    await mkdir(dir, { recursive: true });
    const name = `${Date.now()}-${basename(srcPath).replace(/[/\\?%*:|"<>]/g, "_")}`;
    const dest = path.join(dir, name);
    const out = await run("cp", ["-f", srcPath, dest], { timeoutMs: 30000 });
    if ((out.code ?? 1) !== 0) return null;
    return dest;
  } catch {
    return null;
  }
}

/** Add unique paths up to Slack's limit. */
export function addPendingPaths(current: string[], nextPaths: string[]): string[] {
  const out = [...current];
  for (const p of nextPaths) {
    if (out.length >= MAX_PENDING_FILES) break;
    if (!p || out.includes(p)) continue;
    out.push(p);
  }
  return out;
}

export async function addPendingUris(
  paths: LaxPaths,
  current: string[],
  uris: string[],
): Promise<string[]> {
  let out = [...current];
  for (const u of uris) {
    if (out.length >= MAX_PENDING_FILES) break;
    const src = fileUrlToPath(u);
    if (!src) continue;
    const staged = await stagePendingFile(paths, src);
    if (staged) out = addPendingPaths(out, [staged]);
  }
  return out;
}

/**
 * Save a pasted image into `~/.cache/lax/pasted` (Zig `savePicture`);
 * 7-day cleanup is best-effort on write.
 */
export async function savePastedImage(
  paths: LaxPaths,
  bytes: Uint8Array,
  ext = "png",
): Promise<string | null> {
  try {
    await paths.ensureCacheDir();
    const dir = path.join(paths.cacheRoot, "pasted");
    await mkdir(dir, { recursive: true });
    if (bytes.length > 8 << 20) return null;
    const name = `paste-${Date.now()}.${ext}`;
    const dest = path.join(dir, name);
    await writeFile(dest, bytes);
    return dest;
  } catch {
    return null;
  }
}

/**
 * Stage files from the attach button (`Picker.pickFiles`) under their own
 * names in `~/.cache/lax/pending`. Returns the new pending list; files too
 * large to read are skipped.
 */
export async function addPickedFiles(
  paths: LaxPaths,
  current: string[],
  picked: PickedFile[],
): Promise<{ pending: string[]; skipped: number }> {
  let out = [...current];
  let skipped = 0;
  try {
    await paths.ensureCacheDir();
    const dir = path.join(paths.cacheRoot, "pending");
    await mkdir(dir, { recursive: true });
    for (const f of picked) {
      if (out.length >= MAX_PENDING_FILES) break;
      if (f.status !== "read" || !f.file) {
        skipped++;
        continue;
      }
      try {
        const bytes = new Uint8Array(await f.file.arrayBuffer());
        const name = `${Date.now()}-${f.name.replace(/[/\\?%*:|"<>]/g, "_")}`;
        const dest = path.join(dir, name);
        await writeFile(dest, bytes);
        out = addPendingPaths(out, [dest]);
      } catch {
        skipped++;
      }
    }
  } catch {
    skipped += picked.length;
  }
  return { pending: out, skipped };
}
