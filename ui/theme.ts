/**
 * Light/dark colors and themes — port of Zig `src/ui/theme.zig`.
 *
 * A theme JSON overrides seeds (`background`, `text`, `primary`, …); derived
 * tones (surface, sidebar/rail, muted, border, hover, onPrimary) follow them
 * unless set by name.
 */
import { readdir, readFile } from "fs/promises";
import * as path from "path";
import { signal } from "nsh";
import type { Appearance, Settings } from "../settings";
import { createLaxPaths } from "../paths";
import forest from "../themes/forest.json?url";
import graphite from "../themes/graphite.json?url";
import lax from "../themes/lax.json?url";
import ocean from "../themes/ocean.json?url";
import rose from "../themes/rose.json?url";

export type ThemeColors = {
  background: string;
  text: string;
  primary: string;
  secondary: string;
  accent: string;
  surface: string;
  sidebar: string;
  rail: string;
  hover: string;
  muted: string;
  border: string;
  danger: string;
  success: string;
  onPrimary: string;
};

export type ThemeDef = {
  id: string;
  name: string;
  author?: string;
  description?: string;
  light?: Partial<ThemeColors>;
  dark?: Partial<ThemeColors>;
  colors?: Partial<ThemeColors>;
};

type Rgb = { r: number; g: number; b: number; a: number };

/** Zig Material You light baseline (`light_theme` + `light_pal`). */
const DEFAULT_LIGHT: ThemeColors = {
  background: "#fef7ff",
  text: "#1d1b20",
  primary: "#6750a4",
  secondary: "#e8def8",
  accent: "#6750a4",
  surface: "#f3edf7",
  sidebar: "#f3edf7",
  rail: "#ece6f0",
  hover: "#ece6f0",
  muted: "#49454f",
  border: "#cac4d0",
  danger: "#b3261e",
  success: "#2e7d32",
  onPrimary: "#ffffff",
};

/** Zig Material You dark baseline. */
const DEFAULT_DARK: ThemeColors = {
  background: "#141218",
  text: "#e6e0e9",
  primary: "#d0bcff",
  secondary: "#4a4458",
  accent: "#d0bcff",
  surface: "#211f26",
  sidebar: "#211f26",
  rail: "#2b2930",
  hover: "#2b2930",
  muted: "#cac4d0",
  border: "#49454f",
  danger: "#f2b8b5",
  success: "#81c784",
  onPrimary: "#381e72",
};

const BUILTIN_URLS: Record<string, string> = {
  lax,
  ocean,
  forest,
  graphite,
  rose,
};

const STUBS: ThemeDef[] = [
  { id: "lax", name: "Lax" },
  { id: "ocean", name: "Ocean" },
  { id: "forest", name: "Forest" },
  { id: "graphite", name: "Graphite" },
  { id: "rose", name: "Rose" },
];

let catalog: ThemeDef[] | null = null;
let forceReload = false;
/** Bumped when the catalog changes so Settings re-reads themeList(). */
const catalogEpoch = signal(0);

function parseHex(text: string | undefined | null): Rgb | null {
  if (!text) return null;
  const s = text.startsWith("#") ? text.slice(1) : text;
  if (s.length === 3) {
    const r = parseInt(s[0]! + s[0]!, 16);
    const g = parseInt(s[1]! + s[1]!, 16);
    const b = parseInt(s[2]! + s[2]!, 16);
    if ([r, g, b].some((n) => Number.isNaN(n))) return null;
    return { r: r / 255, g: g / 255, b: b / 255, a: 1 };
  }
  if (s.length === 6 || s.length === 8) {
    const r = parseInt(s.slice(0, 2), 16);
    const g = parseInt(s.slice(2, 4), 16);
    const b = parseInt(s.slice(4, 6), 16);
    if ([r, g, b].some((n) => Number.isNaN(n))) return null;
    let a = 1;
    if (s.length === 8) {
      const av = parseInt(s.slice(6, 8), 16);
      if (Number.isNaN(av)) return null;
      a = av / 255;
    }
    return { r: r / 255, g: g / 255, b: b / 255, a };
  }
  return null;
}

function toHex(c: Rgb): string {
  const ch = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  if (c.a < 1) {
    return `#${ch(c.r)}${ch(c.g)}${ch(c.b)}${ch(c.a)}`;
  }
  return `#${ch(c.r)}${ch(c.g)}${ch(c.b)}`;
}

/** Zig `Color.mix`: `a * (1 - t) + b * t`. */
function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: a.r * (1 - t) + b.r * t,
    g: a.g * (1 - t) + b.g * t,
    b: a.b * (1 - t) + b.b * t,
    a: a.a * (1 - t) + b.a * t,
  };
}

function channelLin(v: number): number {
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance(c: Rgb): number {
  return 0.2126 * channelLin(c.r) + 0.7152 * channelLin(c.g) + 0.0722 * channelLin(c.b);
}

/** Zig `onColor`: near-black on light, white on dark. */
function onColor(c: Rgb): Rgb {
  return luminance(c) > 0.179
    ? { r: 0x1d / 255, g: 0x1b / 255, b: 0x20 / 255, a: 1 }
    : { r: 1, g: 1, b: 1, a: 1 };
}

function solid(c: Rgb): Rgb {
  return { r: c.r, g: c.g, b: c.b, a: 1 };
}

function fromCss(hex: string): Rgb {
  return parseHex(hex) ?? { r: 0, g: 0, b: 0, a: 1 };
}

/**
 * Apply one Zig `Colors` block over a working palette (neutrals → seeds → named).
 */
function applyColors(
  cur: ThemeColors,
  o: Partial<ThemeColors> | undefined,
  dark: boolean,
): ThemeColors {
  if (!o) return cur;
  let out: ThemeColors = { ...cur };

  const bg = parseHex(o.background);
  const fg = parseHex(o.text);
  if (fg) out.text = toHex(fg);
  if (bg) out.background = toHex(solid(bg));

  if (bg || fg) {
    const b = fromCss(out.background);
    const f = fromCss(out.text);
    out.muted = toHex(mix(f, b, 0.28));
    out.border = toHex(mix(b, f, 0.2));
  }
  if (bg) {
    const b = fromCss(out.background);
    const f = fromCss(out.text);
    out.surface = toHex(mix(b, f, 0.04));
    out.hover = toHex(mix(b, f, 0.08));
    // Zig: sidebar (container) follows the derived surface unless named later
    out.sidebar = out.surface;
    out.rail = out.hover;
  }

  const primary = parseHex(o.primary);
  if (primary) {
    const b = fromCss(out.background);
    const f = fromCss(out.text);
    out.primary = toHex(primary);
    out.accent = toHex(primary);
    out.onPrimary = toHex(onColor(primary));
    // Keep a soft selected-row tint as secondary when the theme only sets primary
    if (!o.secondary) {
      out.secondary = toHex(mix(primary, b, dark ? 0.6 : 0.85));
    }
    void f;
  }
  if (o.secondary) {
    const c = parseHex(o.secondary);
    if (c) out.secondary = toHex(c);
  }
  if (o.accent) {
    const c = parseHex(o.accent);
    if (c) out.accent = toHex(c);
  }
  if (o.danger) out.danger = o.danger;
  if (o.success) out.success = o.success;

  // Named overrides win over derived
  if (o.surface) out.surface = o.surface;
  if (o.sidebar) out.sidebar = o.sidebar;
  else if (o.surface) out.sidebar = o.surface;
  if (o.rail) out.rail = o.rail;
  if (o.hover) out.hover = o.hover;
  if (o.muted) out.muted = o.muted;
  if (o.border) out.border = o.border;
  if (o.onPrimary) out.onPrimary = o.onPrimary;
  if (o.background) out.background = o.background;
  if (o.text) out.text = o.text;
  if (o.primary) out.primary = o.primary;

  return out;
}

/** Resolve a theme def for one mode (Zig `theme.resolve`). */
export function resolveThemeDef(def: ThemeDef | null | undefined, dark: boolean): ThemeColors {
  let out = { ...(dark ? DEFAULT_DARK : DEFAULT_LIGHT) };
  if (!def) return out;
  out = applyColors(out, def.colors, dark);
  out = applyColors(out, dark ? def.dark : def.light, dark);
  return out;
}

async function loadUserThemes(): Promise<ThemeDef[]> {
  const paths = createLaxPaths();
  const dirs = [
    path.join(paths.configRoot, "themes"),
    path.join(paths.configRoot, "custom", "themes"),
  ];
  const byId = new Map<string, ThemeDef>();
  for (const dir of dirs) {
    try {
      const names = await readdir(dir);
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        try {
          const text = await readFile(path.join(dir, name), "utf8");
          const json = JSON.parse(text) as ThemeDef;
          const id = json.id || name.replace(/\.json$/i, "");
          byId.set(id, { ...json, id, name: json.name || id });
        } catch {
          /* skip bad theme */
        }
      }
    } catch {
      /* missing dir */
    }
  }
  return [...byId.values()];
}

export async function loadThemes(): Promise<ThemeDef[]> {
  if (catalog && !forceReload) return catalog;
  forceReload = false;
  const defs: ThemeDef[] = [];
  for (const [id, url] of Object.entries(BUILTIN_URLS)) {
    try {
      const res = await fetch(url);
      const json = (await res.json()) as ThemeDef;
      defs.push({ ...json, id: json.id || id, name: json.name || id });
    } catch {
      defs.push({ id, name: id });
    }
  }
  const user = await loadUserThemes();
  for (const c of user) {
    const i = defs.findIndex((d) => d.id === c.id);
    if (i >= 0) defs[i] = c;
    else defs.push(c);
  }
  catalog = defs;
  catalogEpoch.set(catalogEpoch() + 1);
  return defs;
}

/** Force re-scan on next loadThemes; keep showing the current catalog until then. */
export function resetThemeCatalog() {
  forceReload = true;
}

export function themeList(): ThemeDef[] {
  catalogEpoch(); // subscribe so Settings re-renders after load
  return catalog ?? STUBS;
}

export function isDarkMode(settings: Settings, systemDark = false): boolean {
  if (settings.appearance === "dark") return true;
  if (settings.appearance === "light") return false;
  return systemDark;
}

export function resolveColors(settings: Settings, systemDark = false): ThemeColors {
  catalogEpoch();
  const dark = isDarkMode(settings, systemDark);
  const theme = themeList().find((t) => t.id === (settings.theme || "lax"));
  return resolveThemeDef(theme, dark);
}

export function appearanceLabel(a: Appearance): string {
  return a === "system" ? "System" : a === "light" ? "Light" : "Dark";
}
