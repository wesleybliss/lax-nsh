# Lax (Native Shell)

A Slack desktop client written with [Native Shell](https://nsh.dev/) (TSX). This tree is a
**clone of Zig Lax** — source of truth: `/home/wes/dev/lax-slack-clone` (`src/slack/`,
`src/store/`, `src/app/`, `src/ui/`). No Flutter or KMP reference.

## License

[PolyForm Noncommercial 1.0.0](LICENSE)

## Requirements

- [`nsh`](https://nsh.dev/docs/installation.md) (`curl -fsSL https://nsh.dev/install.sh | sh`)
- Linux: GTK 4.14+, `secret-tool` (libsecret) for session keyring
- Optional: Slack desktop signed in; `sqlite3` for encrypted cookie unlock
- Optional: `notify-send` fallback if NSH Notifications are unavailable

## Run

```sh
./run.sh
# or
nsh run
# hot reload in the browser:
nsh run --target web
```

Web debug may also be served via systemd user unit `nsh-lax-web` on `:8790`.

## Sign in

Same bootstrap order as Zig (`src/slack/desktop/` + `src/app/net.zig`):

1. **Saved session** — `secret-tool` lookup (`application=lax-slack-clone`, `kind=session`)
2. **Desktop extract** — temp snapshot of Slack LevelDB + Cookies; LevelDB+snappy scan for
   `localConfig_v2` / `xoxc-` tokens; decrypt `d` cookie (AES-128-CBC + Slack Safe Storage)
3. **Manual paste** — workspace URL, `xoxc-` token, `d` cookie (`xoxd-`)

If decrypt fails (no keyring password / no sqlite3 / locked DB), the manual dialog explains why.

## Test / check / package

```sh
nsh check
nsh test          # smoke UI; does not require live Slack
nsh package --target linux
```

## Releases

Same shape as Zig Lax: push a `vX.Y.Z` tag (or run `./release.sh`) and GitHub Actions
builds Linux packages, writes `latest.json` for `nsh/updater`, and publishes a release.

```sh
./release.sh            # bump patch in nsh.json, tag, push → release workflow
./release.sh --minor
./release.sh -n         # dry run
```

Packaged apps check GitHub (`wesleybliss/lax-nsh`) on launch and every 30 minutes
(Zig `src/app/updater.zig`). Account menu → **Check for updates**; an arrow above the
avatar installs when a newer release is available. Set `LAX_NO_UPDATE=1` to disable.
Dev runs (`nsh run`) never update themselves.

## Layout (mirrors Zig)

| Path | Zig counterpart |
| --- | --- |
| `App.tsx` | `src/ui/app_view.zig` + `src/main.zig` |
| `netSession.ts` | `src/app/net.zig` |
| `store.ts` / `updates.ts` / `models.ts` | `src/store/root.zig` |
| `diskCache.ts` | `src/store/cache.zig` (`~/.cache/lax`) |
| `imageCache.ts` | `src/app/image_cache.zig` |
| `stateFile.ts` | `src/app/state_file.zig` (`state.json`) |
| `settings.ts` | `src/ui/settings.zig` + layout |
| `slack/desktop.ts` + `leveldb.ts` + `snappy.ts` + `cookie.ts` | `src/slack/desktop/` |
| `slack/*` | `src/slack/` |
| `ui/*` | `src/ui/` |
| `appUpdater.ts` | `src/app/updater.zig` |
| `release.sh` / `.github/workflows/` | same in Zig tree |
| `themes/*.json` | `src/ui/themes/` |
| `~/.config/lax/{settings,layout,state,recents}.json` | same paths as Zig |
| `~/.config/lax/themes` + `custom/themes` | Zig theme dirs (custom wins) |
| `COMPARISON.md` | Size / memory notes vs Zig |

## Status vs Zig

**Working (aligned with Zig code):** auth bootstrap (keyring → desktop extract → manual),
conversations/users/unreads, websocket messages/reactions/typing/presence (`presence_sub` /
`presence_query` for DM peers), open/send/older/thread/react/edit/delete/save/mark, channel
ops, feeds (threads/drafts/saved), settings + layout under `~/.config/lax/`, last team in
`state.json`, disk cache (last 25 msgs), hashed image cache under `~/.cache/lax/images`,
prefetch (~10 busy/unread, 600 ms gap), ping 20 s / stale 60 s (`LAX_STALE_SECS`), reconnect
backoff 1…30 s, hover toolbar (recent emoji, forward, edit/delete/mark unread/save/copy),
thread panel with `@`/`#`/`:emoji:` completion, composer completions + file drop/paste chips
+ `files.getUploadURL` upload, desktop notifications (NotifyPrefs/mutes/keywords), live
mark-read while focused, per-workspace settings (`~/.config/lax/settings/<team>.json`, falling
back to `settings.json`), formatting row (bold/italic/strike/link/lists/quote/code, selection
aware) with attach/emoji/mention/send row, conversation details + in-conversation search
(channel menu), user status emoji in DM rows, link right-click menu (open/copy),
multi-line / cross-message text selection, themes rescan on Settings open, periodic GitHub update
checks (packaged builds) with rail tile + “Check for updates”.

**Still open / partial (Zig citations):**

- Huddles UI is a stub (“Coming soon”) — Zig sidebar lists Huddles but has no huddle session
  (`src/ui/app_view.zig`).
- LevelDB snapshot uses `~/.cache/lax/desktop-snap-*` instead of Zig’s `$XDG_RUNTIME_DIR`
  (NSH write caps); parse is Zig’s table/log+snappy with a latin1/UTF-16 decode fallback scan.
- Cookie decrypt needs `sqlite3` + Slack Safe Storage; plaintext Cookies scan as last resort
  (`src/slack/desktop/cookie.zig`, `keyring.zig`).
- `nsh` `writeFile` caps pasted/cached images at 8 MiB (Zig allows larger uploads up to 256 MiB
  via direct file read).

See `COMPARISON.md` for binary size / memory notes vs Zig.
