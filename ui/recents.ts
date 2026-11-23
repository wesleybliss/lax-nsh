/** Recent reaction emoji — Zig keeps `recent_emoji`; NSH uses `~/.config/lax/recents.json`. */
import { readFile, writeFile } from "fs/promises";
import type { LaxPaths } from "../paths";

export const RECENT_DEFAULTS = ["+1", "eyes", "raised_hands"] as const;
const MAX = 8;

export type RecentsState = { emoji: string[] };

function stripTone(name: string): string {
  const i = name.indexOf("::");
  return i >= 0 ? name.slice(0, i) : name;
}

export class RecentsStore {
  private names: string[] = [];

  constructor(private paths: LaxPaths) {}

  list(): string[] {
    return [...this.names];
  }

  /** First `n` to show: history, then defaults not already present. */
  top(n = 3): string[] {
    const out: string[] = [];
    for (const name of this.names) {
      if (out.length >= n) return out;
      out.push(name);
    }
    for (const d of RECENT_DEFAULTS) {
      if (out.length >= n) break;
      if (!out.includes(d)) out.push(d);
    }
    return out;
  }

  push(name: string) {
    const base = stripTone(name).trim();
    if (!base || base.length > 40) return;
    this.names = [base, ...this.names.filter((x) => x !== base)].slice(0, MAX);
    void this.save().catch(() => undefined);
  }

  async load(): Promise<void> {
    try {
      const text = await readFile(this.paths.configFile("recents.json"), "utf8");
      const json = JSON.parse(text) as Partial<RecentsState>;
      if (Array.isArray(json.emoji)) {
        this.names = json.emoji
          .filter((x): x is string => typeof x === "string" && x.length > 0)
          .map(stripTone)
          .slice(0, MAX);
      }
    } catch {
      this.names = [];
    }
  }

  async save(): Promise<void> {
    await this.paths.ensureConfigDir();
    await writeFile(
      this.paths.configFile("recents.json"),
      JSON.stringify({ emoji: this.names } satisfies RecentsState, null, 2),
    );
  }
}
