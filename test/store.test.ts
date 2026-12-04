import { expect, test } from "nsh/test"
import { Store } from "../store"
import { fromFMessage, toFMessage } from "../diskCache"
import { emptyChannel, emptyMessage, type Message } from "../models"
import type { Update } from "../updates"

const TEAM = "T1"
const PARENT = "1700000001.000100"

function seed(parent: Partial<Message> = {}) {
    const store = new Store()
    const apply = (update: Update) => store.apply({ update, teamId: TEAM })
    apply({ kind: "teams", list: [{ id: TEAM, name: "t", url: "u" }], active: TEAM })
    apply({
        kind: "channels",
        channels: [emptyChannel({ id: "C1", name: "general", kind: "channel" })],
    })
    apply({
        kind: "history",
        channel: "C1",
        hasMore: false,
        older: false,
        messages: [emptyMessage({ ts: PARENT, text: "parent", replyCount: 2, ...parent })],
    })
    const parentOf = () => store.ui.spaces[TEAM]!.channels[0]!.messages[0]!
    return { store, apply, parentOf }
}

const reply = (ts: string) =>
    emptyMessage({ ts, threadTs: PARENT, user: "U1", text: "r" })

test("the same reply applied twice counts once", () => {
    const { apply, parentOf } = seed()
    const r = reply("1700000002.000100")
    apply({ kind: "message", channel: "C1", message: r })
    apply({ kind: "message", channel: "C1", message: r })
    expect(parentOf().replyCount).toBe(3)
    expect(parentOf().latestReply).toBe(r.ts)
})

test("a reply the server already counted is not counted again", () => {
    const { apply, parentOf } = seed({ latestReply: "1700000002.000100" })
    apply({ kind: "message", channel: "C1", message: reply("1700000002.000100") })
    expect(parentOf().replyCount).toBe(2)
})

test("deleting a reply lowers the parent count and leaves the open thread", () => {
    const { apply, parentOf, store } = seed()
    const r = reply("1700000002.000100")
    apply({ kind: "threadOpen", channel: "C1", threadTs: PARENT })
    apply({ kind: "threadHistory", channel: "C1", threadTs: PARENT, messages: [r] })
    apply({ kind: "deleted", channel: "C1", ts: r.ts, threadTs: PARENT })
    expect(parentOf().replyCount).toBe(1)
    expect(store.ui.spaces[TEAM]!.thread!.messages.length).toBe(0)
})

test("the reply count never goes below zero", () => {
    const { apply, parentOf } = seed({ replyCount: 0 })
    apply({ kind: "deleted", channel: "C1", ts: "1700000002.000100", threadTs: PARENT })
    expect(parentOf().replyCount).toBe(0)
})

test("a changed event sets the reply count absolutely", () => {
    const { apply, parentOf } = seed()
    apply({
        kind: "edited",
        channel: "C1",
        ts: PARENT,
        text: "parent edited",
        files: [],
        replyCount: 7,
        latestReply: "1700000009.000100",
    })
    expect(parentOf().replyCount).toBe(7)
    expect(parentOf().latestReply).toBe("1700000009.000100")
    expect(parentOf().text).toBe("parent edited")
})

test("an edit without counts keeps the existing ones", () => {
    const { apply, parentOf } = seed()
    apply({ kind: "edited", channel: "C1", ts: PARENT, text: "x", files: [] })
    expect(parentOf().replyCount).toBe(2)
})

test("the disk cache keeps files, bot name, hidden and latest reply", () => {
    const file = {
        id: "F1",
        name: "a.png",
        mimetype: "image/png",
        link: "l",
        url: "u",
        thumb: "t",
        thumbW: 1,
        thumbH: 2,
    }
    const m = emptyMessage({
        ts: PARENT,
        botName: "robot",
        hidden: true,
        latestReply: "1700000002.000100",
        files: [file],
    })
    const back = fromFMessage(JSON.parse(JSON.stringify(toFMessage(m))))
    expect(back.files).toEqual([file])
    expect(back.botName).toBe("robot")
    expect(back.hidden).toBe(true)
    expect(back.latestReply).toBe("1700000002.000100")
})

test("an old cache entry without the new fields still loads", () => {
    const back = fromFMessage({ ts: PARENT, text: "old" })
    expect(back.files).toEqual([])
    expect(back.hidden).toBe(false)
    expect(back.latestReply).toBe("")
})
