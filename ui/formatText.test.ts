import { expect, test } from "nsh/test"
import { applyFormat, type FormatKind } from "./formatText"

function check(
    kind: FormatKind,
    text: string,
    sel: [number, number],
    url: string | null,
    wantText: string,
    wantSel: [number, number],
) {
    const got = applyFormat(text, { start: sel[0], end: sel[1] }, kind, url)
    expect(got.text).toBe(wantText)
    expect([got.selection.start, got.selection.end]).toEqual(wantSel)
}

test("inline marks wrap the selection and come off again", () => {
    check("bold", "say hello now", [4, 9], null, "say *hello* now", [5, 10])
    check("bold", "say *hello* now", [5, 10], null, "say hello now", [4, 9])
    check("italic", "x", [1, 1], null, "x__", [2, 2])
    check("strike", "a b", [0, 3], null, "~a b~", [1, 4])
    // Spaces at the edges stay outside the marks
    check("code", "a  hi  b", [1, 7], null, "a  `hi`  b", [4, 6])
})

test("code block fences the selection", () => {
    check("codeBlock", "ls -la", [0, 6], null, "```\nls -la\n```", [4, 10])
    check("codeBlock", "```\nls -la\n```", [4, 10], null, "ls -la", [0, 6])
    check("codeBlock", "", [0, 0], null, "```\n\n```", [4, 4])
})

test("quote and lists mark every line they touch", () => {
    check("quote", "one\ntwo", [0, 7], null, "> one\n> two", [11, 11])
    check("quote", "> one\n> two", [0, 11], null, "one\ntwo", [7, 7])
    check("bullets", "a\n\nb", [0, 4], null, "• a\n\n• b", [8, 8])
    check("numbers", "a\nb\nc", [0, 5], null, "1. a\n2. b\n3. c", [14, 14])
    check("numbers", "1. a\n2. b", [0, 9], null, "a\nb", [3, 3])
    // Only the lines touched; a mixed block gets the marker on all
    check("bullets", "x\ny\nz", [2, 3], null, "x\n• y\nz", [5, 5])
    check("bullets", "• a\nb", [0, 5], null, "• a\n• b", [7, 7])
    check("bullets", "", [0, 0], null, "• ", [2, 2])
})

test("link wraps the selection, or leaves an address to type over", () => {
    check("link", "see docs now", [4, 8], "https://x.dev", "see <https://x.dev|docs> now", [19, 23])
    check("link", "see docs now", [4, 8], null, "see <https://|docs> now", [5, 13])
    check("link", "", [0, 0], null, "<https://|link>", [1, 9])
})
