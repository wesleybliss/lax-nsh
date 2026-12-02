/**
 * Installed font families for Settings — mirrors Zig `loadFontNames`
 * (`src/ui/app_view.zig`), via fontconfig on Linux.
 */
import { signal } from "nsh";
import { platform, run } from "process";

const FALLBACK = [
  "Inter",
  "Noto Sans",
  "Source Sans 3",
  "IBM Plex Sans",
  "Noto Serif",
  "Source Serif 4",
  "IBM Plex Serif",
  "Literata",
  "DejaVu Sans",
  "DejaVu Serif",
  "Liberation Sans",
  "Liberation Serif",
  "FreeSans",
  "FreeSerif",
  "Cantarell",
  "Ubuntu",
  "Roboto",
  "Arial",
  "Helvetica",
  "Times New Roman",
  "Georgia",
  "Courier New",
  "Menlo",
  "Monaco",
  "Consolas",
];

/** Cached sorted family names (empty until first load). */
export const systemFonts = signal<string[]>([]);

let loading: Promise<string[]> | null = null;

function uniqSorted(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name || name.startsWith(".")) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  return out;
}

async function fromFcList(): Promise<string[] | null> {
  try {
    const out = await run("fc-list", [":", "family"], { timeoutMs: 8000 });
    if ((out.code ?? 1) !== 0 || !out.stdout.trim()) return null;
    const names: string[] = [];
    for (const line of out.stdout.split("\n")) {
      for (const part of line.split(",")) {
        const name = part.trim();
        if (name) names.push(name);
      }
    }
    return uniqSorted(names);
  } catch {
    return null;
  }
}

/** Load installed families once; safe to call repeatedly (Settings open). */
export function loadSystemFonts(): Promise<string[]> {
  if (systemFonts().length > 0) return Promise.resolve(systemFonts());
  if (loading) return loading;
  loading = (async () => {
    let names: string[] | null = null;
    if (platform === "linux" || platform === "macos") {
      names = await fromFcList();
    }
    const list = names && names.length > 0 ? names : uniqSorted(FALLBACK);
    systemFonts.set(list);
    loading = null;
    return list;
  })();
  return loading;
}
