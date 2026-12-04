import { Clipboard, effect, keymap, Picker, signal, Text, View, type InputRef, type PickedFile } from "nsh";
import { Dialog, EmojiPicker, Input } from "nsh/base";
import type { Channel, User } from "../models";
import { emojiNameForGlyph, emojiSearchContains } from "../slack/emoji";
import { applyFormat, type FormatKind } from "./formatText";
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
const SHORT_LINES = 2;
const TALL_LINES = 10;
const LINE_PX = 22;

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

/** Zig's formatting row, left to right; a gap marks a group break. */
const FORMAT_BUTTONS: Array<{ kind: FormatKind; label: string; tip: string; style?: string } | null> = [
  { kind: "bold", label: "B", tip: "Bold", style: "font-bold" },
  { kind: "italic", label: "I", tip: "Italic", style: "italic" },
  { kind: "strike", label: "S", tip: "Strikethrough", style: "line-through" },
  null,
  { kind: "link", label: "🔗", tip: "Link (uses the address on the clipboard)" },
  null,
  { kind: "numbers", label: "1.", tip: "Numbered list" },
  { kind: "bullets", label: "•", tip: "Bulleted list" },
  null,
  { kind: "quote", label: "❝", tip: "Quote" },
  null,
  { kind: "code", label: "</>", tip: "Code" },
  { kind: "codeBlock", label: "{ }", tip: "Code block" },
];

/** Slack takes ~8 MiB through `writeFile` here (see pendingFiles). */
const PICK_MAX_BYTES = 8 << 20;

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
  /** The attach button picked these files. */
  onPickFiles?: (files: PickedFile[]) => void;
  /** Hide formatting toolbar (edit bars stay compact). */
  showFormatBar?: boolean;
  testID?: string;
}) {
  const canSend = () => props.value().trim().length > 0 || !!props.canSendEmpty;
  const colors = props.colors;
  const index = signal(0);
  const dismissedAt = signal(0);
  const mentions = signal<MentionMap[]>([]);
  const selection = signal({ start: 0, end: 0 });
  const caret = () => selection().end;
  const expanded = signal(false);
  const formatOpen = signal(props.showFormatBar !== false);
  const emojiOpen = signal(false);
  let inputRef: InputRef | null = null;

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
    const at = t.start + cand.insert.length;
    selection.set({ start: at, end: at });
    if (cand.token) {
      const shown = cand.insert.trimEnd();
      const prev = mentions().filter((m) => m.shown !== shown);
      mentions.set([...prev, { shown, token: cand.token }]);
    }
    index.set(0);
  };

  const send = () => {
    if (!canSend()) return;
    const expandedText = expandMentions(props.value().trim(), mentions());
    mentions.set([]);
    props.onSend(expandedText);
  };

  const format = async (kind: FormatKind) => {
    let url: string | null = null;
    if (kind === "link") {
      // A link takes the address on the clipboard, if it holds one
      try {
        const clip = (await Clipboard.readText()).trim();
        if (/^https?:\/\//i.test(clip)) url = clip;
      } catch {
        /* no clipboard */
      }
    }
    const next = applyFormat(props.value(), selection(), kind, url);
    props.onChange(next.text);
    selection.set(next.selection);
    inputRef?.focus();
  };

  const insertAtCaret = (text: string) => {
    const sel = selection();
    const from = Math.min(sel.start, sel.end);
    const to = Math.max(sel.start, sel.end);
    const value = props.value();
    props.onChange(value.slice(0, from) + text + value.slice(to));
    const at = from + text.length;
    selection.set({ start: at, end: at });
    inputRef?.focus();
  };

  const attach = async () => {
    if (!props.onPickFiles) return;
    try {
      const picked = await Picker.pickFiles({ multiple: true, maxSize: PICK_MAX_BYTES });
      if (picked.length > 0) props.onPickFiles(picked);
    } catch {
      /* cancelled */
    }
  };

  // Read through accessors: the list changes with every keystroke and caret move
  const active = () => Math.min(index(), Math.max(0, items().length - 1));
  const lines = () => (expanded() ? TALL_LINES : SHORT_LINES);
  const boxH = () => Math.max(44, lines() * LINE_PX + 20);

  // <Input> swallows caret keys and does not report them on onKeyDown; bind
  // while the menu is open so keymap runs first (`when: "always"`).
  effect(() => {
    if (items().length === 0) return;
    return keymap.bind(
      {
        up: () => index.set(index() === 0 ? items().length - 1 : index() - 1),
        down: () => index.set((index() + 1) % items().length),
        tab: () => {
          const cur = items();
          if (cur.length > 0) accept(cur[active()]!);
        },
        escape: () => {
          const t = tok();
          if (t) dismissedAt.set(t.start + 1);
        },
      },
      { when: "always", repeat: true },
    );
  });

  const IconBtn = (
    label: string,
    tip: string,
    onPress: () => void,
    testID: string,
    opts: { active?: boolean; cls?: string; large?: boolean } = {},
  ) => (
    <View
      role="button"
      tooltip={tip}
      onPress={onPress}
      class={`${opts.large ? "size-8" : "size-7"} items-center justify-center rounded-md hover:bg-black/5`}
      style={opts.active ? { backgroundColor: colors().hover } : undefined}
      testID={testID}
    >
      <Text
        class={`${opts.large ? "text-[17px] leading-6" : "text-[13px]"} font-semibold ${opts.cls ?? ""}`}
        style={{ color: colors().muted }}
      >
        {label}
      </Text>
    </View>
  );

  return (
    <View
      class="relative overflow-visible rounded-lg border"
      style={{ borderColor: colors().border }}
      testID={props.testID ?? "composer-wrap"}
    >
      {/* Zig expandToggle — sits on the top border */}
      <View
        role="button"
        tooltip={expanded() ? "Collapse composer" : "Expand composer"}
        onPress={() => expanded.set(!expanded())}
        class="absolute -top-2.5 right-3 z-10 size-5 items-center justify-center rounded-md border"
        style={{
          backgroundColor: colors().rail,
          borderColor: colors().border,
        }}
        testID="composer-expand"
      >
        <Text class="text-[11px]" style={{ color: colors().muted }}>
          {expanded() ? "▾" : "▴"}
        </Text>
      </View>

      {items().length > 0 ? (
        <View
          class="absolute bottom-full left-0 right-0 z-20 mb-1 max-h-[220px] overflow-hidden rounded-lg border shadow-lg"
          style={{ backgroundColor: colors().surface, borderColor: colors().border }}
          testID="composer-complete"
        >
          <Each of={items()} key={(c) => c.label}>
            {(c, i) => (
              <View
                role="button"
                onPress={() => accept(c())}
                class="flex-row items-center gap-2 px-3 py-1.5"
                style={{
                  backgroundColor: i() === active() ? colors().hover : undefined,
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

      {formatOpen() ? (
        <View
          class="flex-row items-center gap-0.5 border-b px-1.5 py-1"
          style={{ borderColor: colors().border, backgroundColor: colors().surface }}
          testID="composer-format-bar"
        >
          {FORMAT_BUTTONS.map((b) =>
            b === null ? (
              <View class="mx-1 h-4 w-px" style={{ backgroundColor: colors().border }} />
            ) : (
              IconBtn(b.label, b.tip, () => void format(b.kind), `fmt-${b.kind}`, {
                cls: b.style,
                large: true,
              })
            ),
          )}
        </View>
      ) : null}

      <Input
        ref={(r) => {
          inputRef = r;
        }}
        value={props.value()}
        selectedRange={selection()}
        onSelectionChange={(e) => selection.set({ start: e.start, end: e.end })}
        onChange={({ value }) => {
          props.onChange(value);
          const t = detect(value, caret());
          if (!t || dismissedAt() !== t.start + 1) dismissedAt.set(0);
          index.set(0);
        }}
        onSubmit={() => {
          const cur = items();
          if (cur.length > 0) {
            accept(cur[active()]!);
            return;
          }
          send();
        }}
        onPaste={(e) => {
          if (!props.onPasteFiles) return;
          const uris = e.uris ?? [];
          const files = e.files ?? [];
          if (uris.length === 0 && files.length === 0) return;
          props.onPasteFiles(files, uris);
        }}
        pasteBehavior={props.onPasteFiles ? "report" : "insert"}
        captureKeys={items().length > 0 ? ["Enter"] : "none"}
        multiline
        submitBehavior="submit"
        returnKeyType="send"
        placeholder={props.placeholder()}
        class="px-3 py-2 text-[15px]"
        style={{
          color: colors().text,
          fontFamily: props.fontFamily?.() || undefined,
          minHeight: boxH(),
          maxHeight: boxH(),
        }}
        testID="composer"
      />

      <View class="flex-row items-center gap-0.5 px-1.5 pb-1.5 pt-0.5" testID="composer-actions">
        {props.onPickFiles
          ? IconBtn("＋", "Attach files", () => void attach(), "composer-attach")
          : null}
        {IconBtn("Aa", "Formatting", () => formatOpen.set(!formatOpen()), "composer-format-toggle", {
          active: formatOpen(),
        })}
        {IconBtn("☺", "Emoji", () => emojiOpen.set(true), "composer-emoji")}
        {IconBtn("@", "Mention someone", () => insertAtCaret("@"), "composer-mention")}
        <View class="flex-1" />
        <View
          role="button"
          tooltip="Send"
          onPress={send}
          class="h-7 w-9 items-center justify-center rounded-md"
          style={{ backgroundColor: canSend() ? colors().accent : undefined }}
          testID="composer-send"
        >
          <Text
            class="text-[14px] font-semibold"
            style={{ color: canSend() ? "#ffffff" : colors().muted }}
          >
            ➤
          </Text>
        </View>
      </View>

      <Dialog
        open={emojiOpen()}
        closeOnEscape
        closeOnBackdropPress
        onOpenChange={({ open }) => {
          if (!open) emojiOpen.set(false);
        }}
        backdropClass="bg-black/40"
        class="w-[360px] rounded-xl p-3 shadow-xl"
        style={{ backgroundColor: colors().surface }}
        accessibilityLabel="Emoji picker"
      >
        <EmojiPicker
          autoFocus
          searchable
          columns={8}
          class="h-[320px]"
          searchClass="mb-2 rounded-md border px-2 py-1.5 text-[14px]"
          searchStyle={{ borderColor: colors().border, color: colors().text }}
          itemClass="size-9 items-center justify-center rounded-md hover:bg-black/5"
          onSelect={({ emoji }) => {
            const name = emojiNameForGlyph(emoji);
            insertAtCaret(name ? `:${name}: ` : emoji);
            emojiOpen.set(false);
          }}
          onCancel={() => emojiOpen.set(false)}
        />
      </Dialog>
    </View>
  );
}
