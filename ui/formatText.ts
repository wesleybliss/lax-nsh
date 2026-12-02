/**
 * The message box's formatting buttons — port of Zig `src/ui/format.zig`.
 * What each does to the text in Slack's own markup (`*bold*`, `_italic_`,
 * `~strike~`, `` `code` ``, `> quote`). Pure edits: text and a selection in,
 * text and the selection to show out (UTF-16 offsets).
 */

export type FormatKind =
    | "bold"
    | "italic"
    | "strike"
    | "code"
    | "codeBlock"
    | "quote"
    | "bullets"
    | "numbers"
    | "link"

export type Selection = { start: number; end: number }

export type FormatResult = { text: string; selection: Selection }

const BULLET = "• "
const QUOTE = "> "
const FENCE_OPEN = "```\n"
const FENCE_CLOSE = "\n```"
const LINK_PLACEHOLDER = "https://"

function isSpace(ch: string): boolean {
    return ch === " " || ch === "\n" || ch === "\t" || ch === "\r"
}

function splice(text: string, from: number, to: number, insert: string): string {
    return text.slice(0, from) + insert + text.slice(to)
}

/**
 * Markers around the selection, or off again if they are already there.
 * Spaces at the selection's edges stay outside: Slack wants the marker
 * right against the word.
 */
function wrap(text: string, from: number, to: number, marker: string): FormatResult {
    let lo = from
    let hi = to
    while (lo < hi && isSpace(text[lo]!)) lo++
    while (hi > lo && isSpace(text[hi - 1]!)) hi--
    const n = marker.length
    const wrapped =
        lo >= n &&
        hi + n <= text.length &&
        text.slice(lo - n, lo) === marker &&
        text.slice(hi, hi + n) === marker
    if (wrapped) {
        const out = splice(splice(text, hi, hi + n, ""), lo - n, lo, "")
        return { text: out, selection: { start: lo - n, end: hi - n } }
    }
    const out = splice(splice(text, hi, hi, marker), lo, lo, marker)
    return { text: out, selection: { start: lo + n, end: hi + n } }
}

/** A fenced block around the selection (or an empty one to type in), or removed. */
function fence(text: string, from: number, to: number): FormatResult {
    const o = FENCE_OPEN.length
    const e = FENCE_CLOSE.length
    const fenced =
        from >= o &&
        to + e <= text.length &&
        text.slice(from - o, from) === FENCE_OPEN &&
        text.slice(to, to + e) === FENCE_CLOSE
    if (fenced) {
        const out = splice(splice(text, to, to + e, ""), from - o, from, "")
        return { text: out, selection: { start: from - o, end: to - o } }
    }
    const out = splice(splice(text, to, to, FENCE_CLOSE), from, from, FENCE_OPEN)
    return { text: out, selection: { start: from + o, end: to + o } }
}

function lineStart(text: string, at: number): number {
    let i = at
    while (i > 0 && text[i - 1] !== "\n") i--
    return i
}

function lineEnd(text: string, at: number): number {
    let i = at
    while (i < text.length && text[i] !== "\n") i++
    return i
}

/** Length of the list or quote marker `kind` starts `line` with, 0 if none. */
function markerLen(line: string, kind: FormatKind): number {
    if (kind === "quote") return line.startsWith(QUOTE) ? QUOTE.length : 0
    if (kind === "bullets") return line.startsWith(BULLET) ? BULLET.length : 0
    const m = /^\d+\. /.exec(line)
    return m ? m[0].length : 0
}

/**
 * A marker at the start of every line the selection touches; off again
 * when all of them have it.
 */
function lines(text: string, from: number, to: number, kind: FormatKind): FormatResult {
    const start = lineStart(text, from)
    // A selection ending right after a line break leaves the next line alone
    const end = lineEnd(text, to > from && text[to - 1] === "\n" ? to - 1 : to)
    const block = text.slice(start, end)
    const rows = block.split("\n")
    let allMarked = true
    for (const row of rows) {
        if (row.length > 0 && markerLen(row, kind) === 0) allMarked = false
    }
    if (rows.length === 1 && block.length === 0) allMarked = false

    let number = 1
    const out = rows.map((row) => {
        const bare = row.slice(markerLen(row, kind))
        if (allMarked) return bare
        // Blank lines in a longer block stay blank
        if (row.length === 0 && rows.length > 1) return ""
        if (kind === "quote") return QUOTE + bare
        if (kind === "bullets") return BULLET + bare
        return `${number++}. ${bare}`
    })
    const joined = out.join("\n")
    const caret = start + joined.length
    return {
        text: splice(text, start, end, joined),
        selection: { start: caret, end: caret },
    }
}

/**
 * `<url|text>` around the selection. With no url the address is a
 * placeholder, selected to type over; with one, the text is.
 */
function link(text: string, from: number, to: number, url: string | null): FormatResult {
    const address = url ?? LINK_PLACEHOLDER
    const label = to > from ? text.slice(from, to) : url == null ? "link" : address
    const full = `<${address}|${label}>`
    const out = splice(text, from, to, full)
    if (url == null) {
        return { text: out, selection: { start: from + 1, end: from + 1 + address.length } }
    }
    const start = from + 2 + address.length
    return { text: out, selection: { start, end: start + label.length } }
}

/** What `kind` does to `sel` of `text`. `url` is what a link points at (null: a placeholder). */
export function applyFormat(
    text: string,
    sel: Selection,
    kind: FormatKind,
    url: string | null = null,
): FormatResult {
    const len = text.length
    const from = Math.min(sel.start, sel.end, len)
    const to = Math.min(Math.max(sel.start, sel.end), len)
    switch (kind) {
        case "bold":
            return wrap(text, from, to, "*")
        case "italic":
            return wrap(text, from, to, "_")
        case "strike":
            return wrap(text, from, to, "~")
        case "code":
            return wrap(text, from, to, "`")
        case "codeBlock":
            return fence(text, from, to)
        case "quote":
        case "bullets":
        case "numbers":
            return lines(text, from, to, kind)
        case "link":
            return link(text, from, to, url)
    }
}
