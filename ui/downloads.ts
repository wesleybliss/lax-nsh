/** Downloads folder helpers — port of Zig `src/app/downloads.zig`. */
import { mkdir, readFile, writeFile } from "fs/promises";
import * as path from "path";
import { homeDir } from "../paths";

/** Resolve XDG downloads dir (or ~/Downloads). */
export async function downloadsDir(): Promise<string> {
  const home = homeDir();
  try {
    const xdg =
      (globalThis as { process?: { env?: Record<string, string> } }).process?.env
        ?.XDG_CONFIG_HOME || path.join(home, ".config");
    const text = await readFile(path.join(xdg, "user-dirs.dirs"), "utf8");
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line.startsWith("XDG_DOWNLOAD_DIR=")) continue;
      let value = line.slice("XDG_DOWNLOAD_DIR=".length).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      const expanded = value.startsWith("$HOME")
        ? home + value.slice("$HOME".length)
        : value;
      if (expanded.startsWith("/") && expanded !== home && expanded !== "/") {
        return expanded;
      }
    }
  } catch {
    /* fall through */
  }
  return path.join(home, "Downloads");
}

export function cleanDownloadName(name: string): string {
  const base = name.replace(/^.*[/\\]/, "");
  const cleaned = base.replace(/[\x00-\x1f\x7f:]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  return cleaned || "file";
}

/** Write bytes without overwriting: `name`, `name (1)`, … */
export async function saveUnique(
  folder: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  await mkdir(folder, { recursive: true });
  const clean = cleanDownloadName(name);
  const ext = path.extname(clean);
  const stem = clean.slice(0, clean.length - ext.length);
  for (let n = 0; n < 1000; n++) {
    const fileName = n === 0 ? clean : `${stem} (${n})${ext}`;
    const dest = path.join(folder, fileName);
    try {
      // Exclusive create via write+flag isn't available; try read first.
      await readFile(dest);
      continue;
    } catch {
      await writeFile(dest, bytes);
      return dest;
    }
  }
  throw new Error("PathAlreadyExists");
}

export function tildePath(full: string): string {
  const home = homeDir();
  if (home && full.startsWith(home + "/")) return "~" + full.slice(home.length);
  return full;
}
