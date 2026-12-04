import { expect, open, test } from "nsh/test"

const desktop = { width: 1200, height: 700, platform: "linux" } as const

test("appending a message shows it as the newest and not a recycled old one", async () => {
    const app = await open("./ChatViewFixture.tsx", desktop)
    expect(app.shows("text:body-60")).toBe(true)
    await app.press("id:append")
    expect(app.shows("text:body-61")).toBe(true)
    expect(app.shows("id:msg-1700000061.000100")).toBe(true)
    // the old rows keep their own text: body-28 must not take a new slot
    expect(app.shows("text:body-28")).toBe(false)
})

test("a reply count set on a message shows its thread indicator", async () => {
    const app = await open("./ChatViewFixture.tsx", desktop)
    expect(app.shows("id:thread-replies-1700000060.000100")).toBe(false)
    await app.press("id:bump")
    expect(app.shows("id:thread-replies-1700000060.000100")).toBe(true)
})

test("editing a message in place shows the new text", async () => {
    const app = await open("./ChatViewFixture.tsx", desktop)
    await app.press("id:edit")
    expect(app.shows("text:edited-in-place")).toBe(true)
    expect(app.shows("text:body-60")).toBe(false)
})

test("editing a thread message in place shows the new text", async () => {
    const app = await open("./ChatViewFixture.tsx", desktop)
    expect(app.shows("text:body-101")).toBe(true)
    await app.press("id:edit-thread")
    expect(app.shows("text:thread-edited")).toBe(true)
    expect(app.shows("text:body-101")).toBe(false)
})
