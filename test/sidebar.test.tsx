import { expect, open, test } from "nsh/test"

const desktop = { width: 400, height: 700, platform: "linux" } as const

test("a channel that turns unread shows its mention badge", async () => {
    const app = await open("./SidebarFixture.tsx", desktop)
    expect(app.shows("random")).toBe(true)
    expect(app.shows("7")).toBe(false)
    await app.press("id:mention")
    await app.wait(300)
    expect(app.shows("7")).toBe(true)
})
