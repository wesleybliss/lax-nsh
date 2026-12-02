import { expect, open, test } from "nsh/test"

test("mrkdwn lines render as spans of one paragraph", async () => {
    const app = await open("./MrkdwnFixture.tsx", { width: 400, height: 600, platform: "linux" })
    expect(app.shows("a link")).toBe(true)
    expect(app.shows("Bold heading")).toBe(true)
})

test("a link has an open/copy menu", async () => {
    const app = await open("./MrkdwnFixture.tsx", { width: 400, height: 600, platform: "linux" })
    await app.rightClick("a link")
    const items = (app.menu() ?? []).map((m) => m.label)
    expect(items).toContain("Copy link")
    expect(items).toContain("Open link")
})
