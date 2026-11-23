import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import type { Channel, User } from "../models";
import { emojiSearchContains } from "../slack/emoji";
import type { ThemeColors } from "./theme";

type Kind = "user" | "channel" | "emoji";

type Candidate = {
  label: string;
  insert: string;
  token?: string;
  glyph?: string;
};

type Token = { kind: Kind; start: number; query: string };

type MentionMap = { shown: string; token: string };

const MAX_ITEMS = 8;

function isSpace(ch: string): boolean {
  return ch === " " || ch === "\n" || ch === "\t" || ch === "\r";
}

function detect(text: string, caret: number): Token | null {
  if (caret > text.length) return null;
  let i = caret;
  while (i > 0 && caret - i <= 40) {
    i -= 1;
    const ch = text[i]!;
    if (isSpace(ch)) return null;
    let kind: Kind | null = null;
    if (ch === "@") kind = "user";
    else if (ch === "#") kind = "channel";
    else if (ch === ":") kind = "emoji";
    else continue;
    if (i !== 0 && !isSpace(text[i - 1]!)) return null;
    const query = text.slice(i + 1, caret);
    if (kind === "emoji" && (query.length < 2 || query.includes(":"))) return null;
    return { kind, start: i, query };
  }
  return null;
}

function containsIgnoreCase(hay: string, needle: string): boolean {
  if (!needle) return true;
  return hay.toLowerCase().includes(needle.toLowerCase());
}

function candidates(
  tok: Token,
  users: Record<string, User>,
  channels: Channel[],
): Candidate[] {
  const q = tok.query;
  const ranked: Array<{ c: Candidate; prefix: boolean }> = [];
  if (tok.kind === "user") {
    for (const special of ["here", "channel"]) {
      if (special.toLowerCase().startsWith(q.toLowerCase())) {
        ranked.push({
          prefix: true,
          c: {
            label: `@${special}`,
            insert: `@${special} `,
            token: `<!${special}>`,
          },
        });
      }
    }
    for (const u of Object.values(users)) {
      if (!containsIgnoreCase(u.name, q)) continue;
      ranked.push({
        prefix: u.name.toLowerCase().startsWith(q.toLowerCase()),
        c: {
          label: `@${u.name}`,
          insert: `@${u.name} `,
          token: `<@${u.id}>`,
        },
      });
    }
  } else if (tok.kind === "channel") {
    for (const ch of channels) {
      if (ch.kind !== "channel" && ch.kind !== "private") continue;
      if (!containsIgnoreCase(ch.name, q)) continue;
      ranked.push({
        prefix: ch.name.toLowerCase().startsWith(q.toLowerCase()),
        c: {
          label: `#${ch.name}`,
          insert: `#${ch.name} `,
          token: `<#${ch.id}>`,
        },
      });
    }
  } else {
    for (const e of emojiSearchContains(q, MAX_ITEMS)) {
      ranked.push({
        prefix: true,
        c: {
          label: `:${e.name}:`,
          insert: `:${e.name}: `,
          glyph: e.glyph,
        },
      });
    }
  }
  if (tok.kind !== "emoji") {
    ranked.sort((a, b) => {
      if (a.prefix !== b.prefix) return a.prefix ? -1 : 1;
      return a.c.label.localeCompare(b.c.label, undefined, { sensitivity: "base" });
    });
  }
  return ranked.slice(0, MAX_ITEMS).map((r) => r.c);
}

/** Expand picked @/# mentions to Slack tokens before send. */
export function expandMentions(text: string, mentions: MentionMap[]): string {
  let out = text;
  for (const m of mentions) {
    if (!m.shown || !m.token) continue;
    out = out.split(m.shown).join(m.token);
  }
  return out;
}

export function Composer(props: {
  value: () => string;
  onChange: (v: string) => void;
  onSend: (expandedText: string) => void;
  placeholder: () => string;
  colors: () => ThemeColors;
  fontFamily?: () => string;
  users?: () => Record<string, User>;
  channels?: () => Channel[];
  /** Zig: Enter on empty box sends just the files. */
  canSendEmpty?: boolean;
  onPasteFiles?: (files: File[], uris: string[]) => void;
  testID?: string;
}) {
  const canSend = () => props.value().trim().length > 0 || !!props.canSendEmpty;
  const colors = props.colors;
  const index = signal(0);
  const dismissedAt = signal(0);
  const mentions = signal<MentionMap[]>([]);
  const caret = signal(0);

  const tok = (): Token | null => {
    const t = detect(props.value(), caret());
    if (!t) return null;
    if (dismissedAt() !== 0 && dismissedAt() === t.start + 1) return null;
    return t;
  };

  const items = (): Candidate[] => {
    const t = tok();
    if (!t) return [];
    return candidates(t, props.users?.() ?? {}, props.channels?.() ?? []);
  };

  const accept = (cand: Candidate) => {
    const t = tok();
    if (!t) return;
    const end = t.start + 1 + t.query.length;
    const next = props.value().slice(0, t.start) + cand.insert + props.value().slice(end);
    props.onChange(next);
    caret.set(t.start + cand.insert.length);
    if (cand.token) {
      const shown = cand.insert.trimEnd();
      const prev = mentions().filter((m) => m.shown !== shown);
      mentions.set([...prev, { shown, token: cand.token }]);
    }
    index.set(0);
  };

  const send = () => {
    if (!canSend()) return;
    const expanded = expandMentions(props.value().trim(), mentions());
    mentions.set([]);
    props.onSend(expanded);
  };

  const list = items();
  const active = Math.min(index(), Math.max(0, list.length - 1));

  return (
    <View
      class="relative overflow-visible rounded-lg border"
      style={{ borderColor: colors().border }}
      testID={props.testID ?? "composer-wrap"}
    >
      {list.length > 0 ? (
        <View
          class="absolute bottom-full left-0 right-0 z-20 mb-1 max-h-[220px] overflow-hidden rounded-lg border shadow-lg"
          style={{ backgroundColor: colors().surface, borderColor: colors().border }}
          testID="composer-complete"
        >
          <Each of={list} key={(c) => c.label}>
            {(c, i) => (
              <View
                role="button"
                onPress={() => accept(c())}
                class="flex-row items-center gap-2 px-3 py-1.5"
                style={{
                  backgroundColor: i() === active ? colors().hover : undefined,
                }}
              >
                {c().glyph ? <Text class="text-[15px]">{c().glyph}</Text> : null}
                <Text class="text-[14px]" style={{ color: colors().text }}>
                  {c().label}
                </Text>
              </View>
            )}
          </Each>
        </View>
      ) : null}
      <Input
        value={props.value()}
        onChange={({ value }) => {
          props.onChange(value);
          caret.set(value.length);
          const t = detect(value, value.length);
          if (!t || dismissedAt() !== t.start + 1) dismissedAt.set(0);
          index.set(0);
        }}
        onSubmit={() => {
          if (list.length > 0) {
            accept(list[active]!);
            return;
          }
          send();
        }}
        onPaste={(e) => {
          if (!props.onPasteFiles) return;
          const uris = e.uris ?? [];
          const files = e.files ?? [];
          if (uris.length === 0 && files.length === 0) return;
          // Zig: file/image paste attaches; report mode skips inserting text
          props.onPasteFiles(files, uris);
        }}
        pasteBehavior={props.onPasteFiles ? "report" : "insert"}
        onKeyDown={(e) => {
          const cur = items();
          if (cur.length === 0) return;
          if (e.key === "ArrowUp") {
            index.set(index() === 0 ? cur.length - 1 : index() - 1);
          } else if (e.key === "ArrowDown") {
            index.set((index() + 1) % cur.length);
          } else if (e.key === "Tab") {
            accept(cur[Math.min(index(), cur.length - 1)]!);
          } else if (e.key === "Escape") {
            const t = tok();
            if (t) dismissedAt.set(t.start + 1);
          }
        }}
        captureKeys={
          list.length > 0
            ? ["ArrowUp", "ArrowDown", "Tab", "Escape", "Enter"]
            : "none"
        }
        multiline
        submitBehavior="submit"
        returnKeyType="send"
        placeholder={props.placeholder()}
        class="min-h-[44px] max-h-[160px] px-3 py-2 text-[15px]"
        style={{
          color: colors().text,
          fontFamily: props.fontFamily?.() || undefined,
        }}
        testID="composer"
      />
      <View
        class="flex-row items-center justify-between px-2 py-1.5"
        style={{ backgroundColor: colors().surface }}
      >
        <Text class="text-[12px]" style={{ color: colors().muted }}>
          Enter to send · drop/paste files · @ # : complete
        </Text>
        <View
          role="button"
          onPress={send}
          class="rounded-md px-3 py-1 active:opacity-80"
          style={{
            backgroundColor: canSend() ? colors().success : `${colors().success}66`,
          }}
          testID="send"
        >
          <Text class="text-[13px] font-semibold text-white">Send</Text>
        </View>
      </View>
    </View>
  );
}
