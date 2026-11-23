import emojiUrl from "../assets/emoji_table.json?url";

export type EmojiEntry = { name: string; glyph: string };

let entries: EmojiEntry[] | null = null;
let uniqueList: EmojiEntry[] | null = null;
let loadPromise: Promise<void> | null = null;

function isFace(glyph: string): boolean {
  if (!glyph) return false;
  const cp = glyph.codePointAt(0) ?? 0;
  return (cp >= 0x1f600 && cp <= 0x1f64f) || (cp >= 0x1f910 && cp <= 0x1f92f);
}

export function ensureEmojiLoaded(): Promise<void> {
  if (entries) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const res = await fetch(emojiUrl);
      const data = (await res.json()) as [string, string][];
      const list = data.map(([name, glyph]) => ({ name, glyph }));
      list.sort((a, b) => a.name.localeCompare(b.name));
      entries = list;
    } catch {
      entries = [
        { name: "+1", glyph: "👍" },
        { name: "-1", glyph: "👎" },
        { name: "heart", glyph: "❤️" },
        { name: "eyes", glyph: "👀" },
        { name: "fire", glyph: "🔥" },
        { name: "tada", glyph: "🎉" },
        { name: "smile", glyph: "😄" },
        { name: "thinking_face", glyph: "🤔" },
        { name: "white_check_mark", glyph: "✅" },
        { name: "rocket", glyph: "🚀" },
      ];
    }
  })();
  return loadPromise;
}

export function emojiEntries(): EmojiEntry[] {
  return entries ?? [];
}

export function emojiUnique(): EmojiEntry[] {
  if (uniqueList) return uniqueList;
  const faces: EmojiEntry[] = [];
  const rest: EmojiEntry[] = [];
  const seen = new Set<string>();
  for (const e of emojiEntries()) {
    if (seen.has(e.glyph)) continue;
    seen.add(e.glyph);
    if (isFace(e.glyph)) faces.push(e);
    else rest.push(e);
  }
  uniqueList = [...faces, ...rest];
  return uniqueList;
}

export function emojiLookup(name: string): string | null {
  const list = emojiEntries();
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = list[mid]!.name.localeCompare(name);
    if (cmp === 0) return list[mid]!.glyph;
    if (cmp < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

export function emojiForReaction(name: string): string | null {
  const marker = "::skin-tone-";
  const toneAt = name.indexOf(marker);
  if (toneAt < 0) return emojiLookup(name);
  return emojiLookup(name.slice(0, toneAt)) ?? emojiLookup(name);
}

export function emojiSearchContains(query: string, limit = 200): EmojiEntry[] {
  const q = query.trim().replaceAll(":", "").toLowerCase();
  if (!q) return emojiUnique();
  const out: EmojiEntry[] = [];
  const seen = new Set<string>();
  for (const e of emojiEntries()) {
    if (out.length >= limit) break;
    if (!e.name.toLowerCase().includes(q)) continue;
    if (seen.has(e.glyph)) continue;
    seen.add(e.glyph);
    out.push(e);
  }
  return out;
}

/** Replace `:shortcode:` with glyphs. */
export function expandShortcodes(text: string): string {
  return text.replace(/:([a-z0-9_+-]+):/gi, (full, name: string) => {
    return emojiLookup(name) ?? full;
  });
}

/** Best-effort glyph → Slack shortcode for reactions. */
export function emojiNameForGlyph(glyph: string): string | null {
  for (const e of emojiEntries()) {
    if (e.glyph === glyph) return e.name;
  }
  return null;
}
