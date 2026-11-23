import { expect, open, test } from "nsh/test";

const desktop = { width: 1200, height: 800 };

test("opens shell without live Slack", async () => {
  const app = await open("./App.tsx", desktop);
  expect(app.shows("id:lax-root")).toBe(true);
  expect(app.shows("id:workspace-rail")).toBe(true);
  expect(app.shows("id:sidebar")).toBe(true);

  // Without credentials: sign-in dialog / connecting banner / empty chat —
  // never the old synthetic "eng-platform" channel pretending to be connected.
  const texts = app.texts().join("\n");
  const hasCredPrompt =
    app.shows("Sign in") ||
    /xoxc|Paste|session|credential|Slack desktop|Connecting/i.test(texts);
  const hasChatShell = app.shows("id:chat");
  expect(hasCredPrompt || hasChatShell).toBe(true);
  expect(app.shows("eng-platform")).toBe(false);
});

test("manual credentials dialog accepts paste fields when shown", async () => {
  const app = await open("./App.tsx", desktop);
  await app.wait(800);
  if (app.shows("id:manual-credentials") || app.shows("Sign in")) {
    if (app.shows("id:cred-url")) {
      await app.type("id:cred-url", "https://example.slack.com");
      await app.type("id:cred-token", "xoxc-test-token");
      await app.type("id:cred-cookie", "xoxd-test-cookie");
      expect(app.shows("id:cred-connect")).toBe(true);
    }
  } else {
    expect(app.shows("id:lax-root")).toBe(true);
  }
});
