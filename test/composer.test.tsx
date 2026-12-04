import { expect, open, test } from "nsh/test"

const desktop = { width: 800, height: 600, platform: "linux" } as const

test("the bottom row has attach, formatting, emoji, mention and send", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    for (const id of [
        "composer-attach",
        "composer-format-toggle",
        "composer-emoji",
        "composer-mention",
        "composer-send",
    ]) {
        expect(app.shows(`id:${id}`)).toBe(true)
    }
})

test("the formatting row can be hidden and shown", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    expect(app.shows("id:composer-format-bar")).toBe(true)
    await app.press("id:composer-format-toggle")
    expect(app.shows("id:composer-format-bar")).toBe(false)
})

test("a list button marks the line being typed", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    await app.type("id:composer", "hello")
    await app.press("id:fmt-bullets")
    expect(app.value("id:composer")).toBe("• hello")
})

test("the mention button types an @", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    await app.press("id:composer-mention")
    expect(app.value("id:composer")).toBe("@")
})

test("typing @ and a name lists matching users", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    await app.type("id:composer", "hi @al")
    expect(app.shows("id:composer-complete")).toBe(true)
    expect(app.shows("text:@alice")).toBe(true)
    expect(app.shows("text:@bob")).toBe(false)
})

test("typing # and a name lists matching channels", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    await app.type("id:composer", "#gen")
    expect(app.shows("text:#general")).toBe(true)
})

test("arrow down moves autocomplete selection then enter accepts it", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    await app.type("id:composer", "@")
    expect(app.shows("id:composer-complete")).toBe(true)
    await app.keyboard.press("down")
    await app.keyboard.press("Enter")
    expect(app.value("id:composer")).toBe("@bob ")
})

test("escape dismisses autocomplete", async () => {
    const app = await open("./ComposerFixture.tsx", desktop)
    await app.type("id:composer", "@al")
    expect(app.shows("id:composer-complete")).toBe(true)
    await app.keyboard.press("escape")
    expect(app.shows("id:composer-complete")).toBe(false)
    expect(app.value("id:composer")).toBe("@al")
})
