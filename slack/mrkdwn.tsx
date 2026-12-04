import { Clipboard, openUrl, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { expandShortcodes } from "./emoji";

export type MrkdwnStyle =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "codeBlock"
  | "link"
  | "mention"
  | "quote";

export type MrkdwnRun = {
  start: number;
  end: number;
  style: MrkdwnStyle;
  target?: string;
};

export type RenderedMrkdwn = { text: string; runs: MrkdwnRun[] };

type ResolveUser = (id: string) => string | null | undefined;
type ResolveChannel = (id: string) => string | null | undefined;

function unescape(s: string): string {
  return s.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
}

export function renderMrkdwn(
  raw: string,
  resolveUser: ResolveUser = () => null,
  resolveChannel: ResolveChannel = () => null,
): RenderedMrkdwn {
  let out = "";
  const runs: MrkdwnRun[] = [];
  let i = 0;
  while (i < raw.length) {
    if (raw.startsWith("```", i)) {
      const end = raw.indexOf("```", i + 3);
      const close = end < 0 ? raw.length : end;
      const start = out.length;
      out += raw.slice(i + 3, close).replace(/^\n|\n$/g, "");
      runs.push({ start, end: out.length, style: "codeBlock" });
      i = end < 0 ? raw.length : end + 3;
    } else if (raw[i] === "`") {
      const end = raw.indexOf("`", i + 1);
      if (end > i) {
        const start = out.length;
        out += raw.slice(i + 1, end);
        runs.push({ start, end: out.length, style: "code" });
        i = end + 1;
      } else {
        out += raw[i];
        i++;
      }
    } else if (raw[i] === "<") {
      const close = raw.indexOf(">", i + 1);
      if (close < 0 || raw.slice(i, close).includes("\n")) {
        out += "<";
        i++;
      } else {
        const body = raw.slice(i + 1, close);
        const bar = body.indexOf("|");
        const target = bar >= 0 ? body.slice(0, bar) : body;
        const label = bar >= 0 ? body.slice(bar + 1) : null;
        const start = out.length;
        if (target.startsWith("@")) {
          const id = target.slice(1);
          out += `@${label ?? resolveUser(id) ?? id}`;
          runs.push({ start, end: out.length, style: "mention" });
        } else if (target.startsWith("#")) {
          const id = target.slice(1);
          out += `#${label ?? resolveChannel(id) ?? id}`;
          runs.push({ start, end: out.length, style: "mention" });
        } else if (target.startsWith("!")) {
          out += `@${label ?? target.slice(1)}`;
          runs.push({ start, end: out.length, style: "mention" });
        } else {
          out += label ?? unescape(target);
          runs.push({
            start,
            end: out.length,
            style: "link",
            target: unescape(target),
          });
        }
        i = close + 1;
      }
    } else if (raw.startsWith("&lt;", i)) {
      out += "<";
      i += 4;
    } else if (raw.startsWith("&gt;", i)) {
      out += ">";
      i += 4;
    } else if (raw.startsWith("&amp;", i)) {
      out += "&";
      i += 5;
    } else if (raw[i] === "*" || raw[i] === "_" || raw[i] === "~") {
      const mark = raw[i]!;
      const end = raw.indexOf(mark, i + 1);
      if (end > i + 1 && !raw.slice(i + 1, end).includes("\n")) {
        const style: MrkdwnStyle =
          mark === "*" ? "bold" : mark === "_" ? "italic" : "strike";
        const start = out.length;
        const inner = renderMrkdwn(raw.slice(i + 1, end), resolveUser, resolveChannel);
        out += inner.text;
        for (const r of inner.runs) {
          runs.push({ ...r, start: r.start + start, end: r.end + start });
        }
        runs.push({ start, end: out.length, style });
        i = end + 1;
      } else {
        out += mark;
        i++;
      }
    } else if (raw[i] === ">" && (i === 0 || raw[i - 1] === "\n")) {
      const start = out.length;
      i++;
      if (i < raw.length && raw[i] === " ") i++;
      const lineEnd = raw.indexOf("\n", i);
      const close = lineEnd < 0 ? raw.length : lineEnd;
      out += raw.slice(i, close);
      runs.push({ start, end: out.length, style: "quote" });
      i = close;
    } else {
      out += raw[i];
      i++;
    }
  }
  return { text: out, runs };
}

function styleClass(style: MrkdwnStyle): string {
  switch (style) {
    case "bold":
      return "font-bold";
    case "italic":
      return "italic";
    case "strike":
      return "line-through";
    case "code":
    case "codeBlock":
      return "font-mono text-[13px] rounded px-1";
    case "link":
    case "mention":
      return "font-medium";
    case "quote":
      return "border-l-2 pl-2";
    default:
      return "";
  }
}

const URL_TOOLTIP_MAX = 80;

/** Real destination of a link, shortened for the hover tooltip. */
function truncateUrl(url: string): string {
  return url.length > URL_TOOLTIP_MAX ? `${url.slice(0, URL_TOOLTIP_MAX - 1)}…` : url;
}

/** Render mrkdwn to Text nodes (links/mentions/emoji shortcodes). */
export function MrkdwnText(props: MrkdwnTextProps) {
  // Rendered in a function so every read of `props` is tracked: rows are
  // recycled and their text changes under the same component.
  const render = () => renderMrkdwnText(props);
  return <>{render()}</>;
}

type MrkdwnTextProps = {
  text: string;
  class?: string;
  /** Theme body text — required for dark mode contrast. */
  color?: string;
  accent?: string;
  muted?: string;
  codeBg?: string;
  fontSize?: number;
  fontFamily?: string;
  resolveUser?: ResolveUser;
  resolveChannel?: ResolveChannel;
};

function renderMrkdwnText(props: MrkdwnTextProps) {
  const accent = props.accent ?? "#1264A3";
  const body = props.color ?? "#1D1C1D";
  const muted = props.muted ?? body;
  const expanded = expandShortcodes(props.text);
  const { text, runs } = renderMrkdwn(
    expanded,
    props.resolveUser,
    props.resolveChannel,
  );
  const baseStyle = {
    color: body,
    fontSize: props.fontSize,
    // Scale line height with the font so tall glyphs are never clipped
    lineHeight: props.fontSize ? Math.round(props.fontSize * 1.45) : undefined,
    fontFamily: props.fontFamily || undefined,
  };
  const multiline = text.includes("\n");
  if (runs.length === 0 && !multiline) {
    return (
      <Text class={props.class} style={baseStyle}>
        {text}
      </Text>
    );
  }
  // Inline pieces sit in a flex row, so a "\n" inside one never breaks the line.
  // Cut at newlines too and lay each line out as its own row.
  const cuts = new Set<number>([0, text.length]);
  for (const r of runs) {
    cuts.add(r.start);
    cuts.add(r.end);
  }
  for (let n = text.indexOf("\n"); n >= 0; n = text.indexOf("\n", n + 1)) {
    cuts.add(n);
    cuts.add(n + 1);
  }
  const points = [...cuts].sort((a, b) => a - b);
  type Line = { nodes: ReturnType<typeof Text>[]; quote: boolean };
  const lines: Line[] = [{ nodes: [], quote: false }];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (a === b) continue;
    const slice = text.slice(a, b);
    if (slice === "\n") {
      lines.push({ nodes: [], quote: false });
      continue;
    }
    const line = lines[lines.length - 1]!;
    const covering = runs.filter((r) => r.start <= a && r.end >= b);
    let cls = "";
    let color: string = body;
    let href: string | undefined;
    let codeBg: string | undefined;
    for (const r of covering) {
      if (r.style === "quote") {
        line.quote = true;
        color = muted;
        continue;
      }
      cls = `${cls} ${styleClass(r.style)}`;
      if (r.style === "link" || r.style === "mention") color = accent;
      if (r.style === "code" || r.style === "codeBlock") {
        codeBg = props.codeBg;
      }
      if (r.style === "link" && r.target) href = r.target;
    }
    // Spans of one paragraph, so a long line wraps (and selects) as a whole
    line.nodes.push(
      <Text
        class={cls}
        style={{
          color,
          ...(codeBg ? { backgroundColor: codeBg } : null),
        }}
        role={href ? "link" : undefined}
        tooltip={href ? truncateUrl(href) : undefined}
        onPress={
          href
            ? () => {
                const url = href!;
                if (/^https?:\/\//i.test(url)) void openUrl(url);
              }
            : undefined
        }
        onContextMenu={
          href
            ? (e) => {
                const url = href!;
                void Menu.popup(
                  [
                    /^https?:\/\//i.test(url) && {
                      label: "Open link",
                      onSelect: () => void openUrl(url),
                    },
                    { label: "Copy link", onSelect: () => void Clipboard.writeText(url) },
                  ],
                  e.pagePosition,
                );
              }
            : undefined
        }
      >
        {slice}
      </Text>,
    );
  }
  const lineClass = props.class ?? "text-[15px] leading-5";
  return (
    <View selectable>
      {lines.map((line) =>
        line.nodes.length === 0 ? (
          <View class="h-3" />
        ) : (
          <View
            class={line.quote ? "border-l-2 pl-2" : undefined}
            style={line.quote ? { borderColor: muted } : undefined}
          >
            <Text class={lineClass} style={baseStyle}>
              {line.nodes}
            </Text>
          </View>
        ),
      )}
    </View>
  );
}
