import {
  Clipboard,
  colorScheme,
  computed,
  effect,
  mount,
  signal,
  Text,
  View,
} from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { windowState, windows } from "nsh/desktop";
import {
  appUpdate,
  applyUpdate,
  checkNow,
  startUpdater,
  updateCheck,
  updateCheckToast,
} from "./appUpdater";
import { loadDiskCache, saveDiskCache } from "./diskCache";
import {
  permalink,
  topViewFeedKind,
  type Channel,
  type FeedKind,
  type TopView,
  type Typing,
} from "./models";
import { NetSession } from "./netSession";
import { createLaxPaths, epochMs } from "./paths";
import {
  clampSettings,
  coerceSidebar,
  defaultSettings,
  SettingsStore,
  type Settings,
} from "./settings";
import { DesktopCredentialSource } from "./slack/desktop";
import { ensureEmojiLoaded } from "./slack/emoji";
import { loadAppState, saveAppState } from "./stateFile";
import { selectedChannel, spaceOf, Store } from "./store";
import { ChatView } from "./ui/ChatView";
import { FeedPage } from "./ui/FeedPage";
import { ConversationDetailsDialog } from "./ui/ConversationDetailsDialog";
import { ConversationSearchDialog } from "./ui/ConversationSearchDialog";
import { ManualCredentials } from "./ui/ManualCredentials";
import { noticeBody, sendDesktopNotice } from "./ui/notify";
import {
  addPendingPaths,
  addPendingUris,
  addPickedFiles,
  savePastedImage,
} from "./ui/pendingFiles";
import { RecentsStore } from "./ui/recents";
import { loadSystemFonts } from "./ui/fonts";
import { SettingsPage } from "./ui/SettingsPage";
import { Sidebar } from "./ui/Sidebar";
import { ThreadPanel } from "./ui/ThreadPanel";
import { isDarkMode, loadThemes, resetThemeCatalog, resolveColors } from "./ui/theme";
import { WorkspaceRail } from "./ui/WorkspaceRail";

/** Lax (NSH): clone of Zig Lax (`/home/wes/dev/lax-slack-clone`). */

const NO_TYPING: Typing[] = [];

function App() {
  const paths = createLaxPaths();
  const settingsStore = new SettingsStore(paths);
  const recents = new RecentsStore(paths);
  const store = new Store();
  const laxDebug = (() => {
    try {
      return !!(globalThis as { process?: { env?: Record<string, string> } }).process
        ?.env?.LAX_DEBUG;
    } catch {
      return false;
    }
  })();
  const session = new NetSession(store, new DesktopCredentialSource(), null, laxDebug);
  session.setCacheSaver(() => {
    void saveDiskCache(paths, store).catch(() => undefined);
  });

  const settings = signal<Settings>(defaultSettings());
  const sidebarWidth = signal(272);
  const settingsOpen = signal(false);
  const selfAway = signal(false);
  const topView = signal<TopView>("none");
  const draft = signal("");
  const draftChannelId = signal<string | null>(null);
  const toastVisible = signal<string | null>(null);
  const manualDismissed = signal(false);
  const lastManualReason = signal<string | null>(null);
  const markedTs = signal("");
  const recentEmoji = signal<string[]>(recents.top(3));
  const pendingFiles = signal<string[]>([]);
  const detailsFor = signal<Channel | null>(null);
  const searchFor = signal<Channel | null>(null);
  // Zig sidebar: keep Threads/Drafts feeds fresh so their top rows can bold.
  const FEED_REFRESH_MS = 30_000;
  const feedAskedMs: Record<FeedKind, number> = { threads: 0, drafts: 0, saved: 0 };
  let feedTeamId = "";

  void paths.ensureConfigDir().catch(() => undefined);
  void paths.ensureCacheDir().catch(() => undefined);
  void loadThemes();
  void ensureEmojiLoaded();
  void recents.load().then(() => recentEmoji.set(recents.top(3)));
  void loadDiskCache(paths, store).catch(() => undefined);
  // Zig updater: check soon after launch, then every 30 minutes
  startUpdater();

  void (async () => {
    const loaded = await settingsStore.load();
    settings.set(loaded);
    const layout = await settingsStore.loadLayout();
    sidebarWidth.set(coerceSidebar(layout.sidebarWidth));
    // Zig layout.json: restore window size
    try {
      const main = windows().find((w) => w.main) ?? windows()[0];
      if (main && layout.width > 0 && layout.height > 0) {
        main.setBounds({ size: { width: layout.width, height: layout.height } });
      }
    } catch {
      /* web / unavailable */
    }
    // Zig `state.json` last_team — prefer that workspace on connect
    const st = await loadAppState(paths);
    if (st.lastTeam) session.setPreferredTeam(st.lastTeam);
    session.start();
  })();

  const saveLayoutNow = (sidebar: number) => {
    const ws = windowState();
    const width = Math.round(
      ws?.contentBounds?.size.width ?? ws?.bounds?.size.width ?? 1280,
    );
    const height = Math.round(
      ws?.contentBounds?.size.height ?? ws?.bounds?.size.height ?? 800,
    );
    void settingsStore
      .saveLayout({
        width,
        height,
        sidebarWidth: coerceSidebar(sidebar),
      })
      .catch(() => undefined);
  };

  // Persist last workspace (Zig state.json) when the active team settles.
  effect(() => {
    const id = store.state().activeTeamId;
    if (id) void saveAppState(paths, { lastTeam: id }).catch(() => undefined);
  });

  // Zig announceUpdateCheck: toast how a manual "Check for updates" went
  effect(() => {
    const result = updateCheck();
    if (!result) return;
    updateCheck.set(null);
    const text = updateCheckToast(result, appUpdate()?.version);
    toastVisible.set(text);
    setTimeout(() => {
      if (toastVisible() === text) toastVisible.set(null);
    }, 2500);
  });

  // Toast, drafts, feeds, manual dialog, live mark-read, desktop notices.
  effect(() => {
    const ui = store.state();
    if (ui.toast) {
      const text = ui.toast;
      toastVisible.set(text);
      store.clearToast();
      setTimeout(() => {
        if (toastVisible() === text) toastVisible.set(null);
      }, 2500);
    }

    const reason = ui.needManualReason;
    if (reason !== lastManualReason()) {
      lastManualReason.set(reason);
      if (reason) manualDismissed.set(false);
    }

    const selected = ui.selectedChannelId;
    if (draftChannelId() !== selected) {
      draftChannelId.set(selected);
      draft.set("");
      markedTs.set("");
      pendingFiles.set([]);
    }

    // Rows bold from these feeds, so keep them fresh while the sidebar shows
    // (Zig `refreshFeed` for threads + drafts every frame, throttled to 30s).
    const teamId = ui.activeTeamId ?? "";
    if (teamId !== feedTeamId) {
      feedTeamId = teamId;
      feedAskedMs.threads = 0;
      feedAskedMs.drafts = 0;
      feedAskedMs.saved = 0;
    }
    const refreshFeed = (kind: FeedKind) => {
      if (!teamId) return;
      const now = epochMs();
      if (feedAskedMs[kind] !== 0 && now - feedAskedMs[kind] <= FEED_REFRESH_MS) return;
      feedAskedMs[kind] = now;
      session.send({ kind: "loadFeed", feedKind: kind });
    };
    if (spaceOf(ui).connection === "online") {
      refreshFeed("threads");
      refreshFeed("drafts");
      const open = topViewFeedKind(topView());
      if (open) refreshFeed(open);
    }

    // Live mark-read (Zig afterUpdates): focused + selected channel's latest.
    const ch = selectedChannel(ui);
    const focused = windowState()?.focused ?? true;
    if (
      ch &&
      ch.latest &&
      ch.latest !== markedTs() &&
      focused &&
      !settingsOpen() &&
      topView() === "none"
    ) {
      markedTs.set(ch.latest);
      store.clearChannelUnread(ch.id);
      session.send({ kind: "mark", channel: ch.id, ts: ch.latest });
    }

    // Desktop notifications for queued notices (skip what we're viewing).
    if (ui.notices.length > 0) {
      const several = ui.teams.length > 1;
      const viewingThread = spaceOf(ui).thread;
      const focusedNow = windowState()?.focused ?? true;
      const toShow = [...ui.notices];
      store.clearNotices();
      for (const n of toShow) {
        const viewing =
          focusedNow &&
          ui.selectedChannelId === n.channel &&
          spaceOf(ui).teamName === n.team &&
          (n.threadTs.length === 0 ||
            (viewingThread?.channel === n.channel && viewingThread.ts === n.threadTs));
        if (viewing) continue;
        const body = noticeBody(n, spaceOf(ui).users);
        const title = several ? `${n.title} · ${n.team}` : n.title;
        void sendDesktopNotice(title, body);
      }
    }
  });

  const applySettings = (next: Settings) => {
    const clamped = clampSettings(next);
    settings.set(clamped);
    void settingsStore.saveTeam(store.state().activeTeamId, clamped).catch(() => undefined);
  };

  // Each workspace keeps its own settings (Zig `settings/<team>.json`).
  const activeTeamId = computed(() => store.state().activeTeamId);
  effect(() => {
    const id = activeTeamId();
    if (!id) return;
    void settingsStore.loadTeam(id).then((loaded) => {
      if (store.state().activeTeamId === id) settings.set(loaded);
    });
  });

  const systemDark = () => colorScheme() === "dark";
  const colors = () => resolveColors(settings(), systemDark());
  const dark = () => isDarkMode(settings(), systemDark());
  const ui = () => store.state();
  const space = () => spaceOf(ui());
  // Computeds only notify when the reference changes, so typing events
  // (which only touch `space.typing`) don't re-run the chat or sidebar.
  const channel = computed(() => selectedChannel(ui()));
  const users = computed(() => space().users);
  const channels = computed(() => space().channels);
  const typing = computed(() => space().typing[channel()?.id ?? ""] ?? NO_TYPING);
  const self = () => space().users[space().selfId];
  const zoom = () => settings().interfaceSize / 100;

  const connectionLabel = () => {
    const st = space().status?.trim() ?? "";
    switch (space().connection) {
      case "connecting":
        return st || "Connecting…";
      case "online":
        return st;
      case "offline":
        return st || "Offline";
    }
  };

  const teamName = () => {
    if (space().teamName) return space().teamName;
    return ui().teams.find((t) => t.id === ui().activeTeamId)?.name ?? "Lax";
  };

  return (
    <View
      class="flex-1 flex-row"
      testID="lax-root"
      style={{
        backgroundColor: colors().background,
        paddingBottom: "env(keyboard-inset-height)",
        scale: zoom(),
        transformOrigin: "top left",
        // Zig `family_override`: UI font applies app-wide; chat overrides per message.
        ...(settings().uiFont ? { fontFamily: settings().uiFont } : {}),
      }}
    >
      <WorkspaceRail
        teams={() => ui().teams}
        activeTeamId={() => ui().activeTeamId}
        self={() => self()}
        selfAway={() => selfAway()}
        colors={colors}
        dark={dark}
        onSelect={(id) => {
          void saveAppState(paths, { lastTeam: id }).catch(() => undefined);
          session.send({ kind: "switchTeam", teamId: id });
        }}
        onToggleAway={() => {
          selfAway.set(!selfAway());
          session.send({ kind: "setPresence", away: selfAway() });
        }}
        onToggleAppearance={() => {
          applySettings({
            ...settings(),
            appearance: dark() ? "light" : "dark",
          });
        }}
        onOpenSettings={() => {
          // Zig: Settings rescans `themes/` + `custom/themes/` when it opens
          resetThemeCatalog();
          void loadThemes();
          void loadSystemFonts();
          settingsOpen.set(true);
          topView.set("none");
        }}
        onCheckUpdates={() => {
          toastVisible.set("Checking for updates…");
          setTimeout(() => {
            if (toastVisible() === "Checking for updates…") toastVisible.set(null);
          }, 2500);
          void checkNow(true);
        }}
        onApplyUpdate={() => {
          void applyUpdate();
        }}
        appUpdate={() => appUpdate()}
      />

      <ResizablePanelGroup
        axis="horizontal"
        class="flex-1"
        handleClass="w-px group-hover:bg-[#1164A3] group-active:bg-[#1164A3]"
        handleStyle={{ backgroundColor: colors().border }}
        handleAccessibilityLabel="Resize the sidebar"
      >
        <ResizablePanel
          size={sidebarWidth()}
          minSize={200}
          maxSize={520}
          fixed
          onResize={({ size }) => {
            sidebarWidth.set(size);
            saveLayoutNow(size);
          }}
          style={{ backgroundColor: colors().sidebar }}
        >
          <Sidebar
            teamName={teamName}
            channels={channels}
            users={users}
            selfId={() => space().selfId}
            selectedId={() =>
              !settingsOpen() && topView() === "none" ? ui().selectedChannelId : null
            }
            topView={() => (settingsOpen() ? "none" : topView())}
            feeds={() => space().feeds}
            sidebarMode={() => space().sidebarMode}
            rowHeight={() => settings().sidebarRow}
            colors={colors}
            onSelect={(id) => {
              settingsOpen.set(false);
              topView.set("none");
              session.send({ kind: "open", channel: id });
            }}
            onTopView={(v) => {
              settingsOpen.set(false);
              topView.set(v);
            }}
            actions={{
              notify: () => space().notify,
              onCopyName: (ch) => {
                const name =
                  ch.kind === "im"
                    ? space().users[ch.userId ?? ""]?.name ?? ch.name
                    : ch.name;
                void Clipboard.writeText(name);
                store.apply({ update: { kind: "toast", text: "Name copied" }, teamId: "" });
              },
              onCopyLink: (ch) => {
                const base =
                  ui()
                    .teams.find((t) => t.id === ui().activeTeamId)
                    ?.url.replace(/\/+$/, "") ?? "";
                const link = base
                  ? `${base}/archives/${ch.id}`
                  : `https://app.slack.com/archives/${ch.id}`;
                void Clipboard.writeText(link);
                store.apply({ update: { kind: "toast", text: "Link copied" }, teamId: "" });
              },
              onInspect: (ch, what) => {
                if (what === "details") {
                  detailsFor.set(ch);
                  session.send({ kind: "details", channel: ch.id });
                } else {
                  store.clearFound();
                  searchFor.set(ch);
                }
              },
              onOp: (channelId, op, arg) => {
                if (op === "star") {
                  store.apply({
                    update: { kind: "channelPlace", channel: channelId, place: "starred" },
                    teamId: ui().activeTeamId,
                  });
                } else if (op === "unstar") {
                  store.apply({
                    update: { kind: "channelPlace", channel: channelId, place: "none" },
                    teamId: ui().activeTeamId,
                  });
                }
                session.send({ kind: "channelOp", channel: channelId, op, arg });
              },
            }}
          />
        </ResizablePanel>

        <ResizablePanel class="flex-1">
          <View class="flex-1 flex-row">
            {settingsOpen() ? (
              <SettingsPage
                settings={() => settings()}
                dark={dark}
                colors={colors}
                onChange={applySettings}
                onClose={() => settingsOpen.set(false)}
              />
            ) : topView() !== "none" ? (
              <FeedPage
                topView={() => topView()}
                feed={() => {
                  const k = topViewFeedKind(topView());
                  return k ? space().feeds[k] : null;
                }}
                channels={channels}
                users={users}
                colors={colors}
                onOpenEntry={(channelId, threadTs) => {
                  topView.set("none");
                  session.send({ kind: "open", channel: channelId });
                  if (threadTs) {
                    session.send({ kind: "openThread", channel: channelId, ts: threadTs });
                  }
                }}
              />
            ) : (
              <>
                <ChatView
                  channel={channel}
                  users={users}
                  channels={channels}
                  typing={typing}
                  teamName={teamName}
                  connectionLabel={connectionLabel}
                  connection={() => space().connection}
                  chatSize={() => settings().chatSize}
                  chatFont={() => settings().chatFont}
                  draft={() => draft()}
                  onDraftChange={(v) => {
                    draft.set(v);
                    const id = ui().selectedChannelId;
                    if (id) session.send({ kind: "typing", channel: id });
                  }}
                  pendingFiles={() => pendingFiles()}
                  onPendingChange={(paths) => pendingFiles.set(paths)}
                  onFileDrop={(uris) => {
                    void addPendingUris(paths, pendingFiles(), uris).then((next) =>
                      pendingFiles.set(next),
                    );
                  }}
                  onPickFiles={(picked) => {
                    void addPickedFiles(paths, pendingFiles(), picked).then((r) => {
                      pendingFiles.set(r.pending);
                      if (r.skipped > 0) {
                        store.apply({
                          update: {
                            kind: "toast",
                            text: `${r.skipped} file${r.skipped === 1 ? "" : "s"} too large to attach`,
                          },
                          teamId: "",
                        });
                      }
                    });
                  }}
                  onPasteFiles={(files, uris) => {
                    void (async () => {
                      let next = await addPendingUris(paths, pendingFiles(), uris);
                      for (const f of files) {
                        try {
                          const buf = await f.arrayBuffer();
                          const bytes = new Uint8Array(buf);
                          if (bytes.length === 0) continue;
                          const saved = await savePastedImage(paths, bytes, "png");
                          if (saved) next = addPendingPaths(next, [saved]);
                        } catch {
                          /* skip */
                        }
                      }
                      pendingFiles.set(next);
                    })();
                  }}
                  onSend={(text) => {
                    const id = ui().selectedChannelId;
                    if (!id) return;
                    const files = pendingFiles();
                    if (files.length > 0) {
                      session.send({
                        kind: "upload",
                        channel: id,
                        text: text.trim(),
                        paths: files,
                      });
                      pendingFiles.set([]);
                      draft.set("");
                      return;
                    }
                    if (!text.trim()) return;
                    session.send({ kind: "send", channel: id, text: text.trim() });
                    draft.set("");
                  }}
                  onLoadOlder={() => {
                    const ch = channel();
                    if (!ch || ch.messages.length === 0) return;
                    session.send({
                      kind: "older",
                      channel: ch.id,
                      before: ch.messages[0]!.ts,
                    });
                  }}
                  colors={colors}
                  actions={{
                    selfId: () => space().selfId,
                    teamUrl: () =>
                      ui().teams.find((t) => t.id === ui().activeTeamId)?.url ?? "",
                    channels,
                    recentEmoji: () => recentEmoji(),
                    downloadFile: (url) => session.downloadFile(url),
                    onFileSaved: (p) => {
                      store.apply({
                        update: { kind: "toast", text: `Saved to ${p}` },
                        teamId: "",
                      });
                    },
                    onOpenThread: (ts) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      session.send({ kind: "openThread", channel: id, ts });
                    },
                    onReplyInPlace: (ts) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      const link = permalink(
                        ui().teams.find((t) => t.id === ui().activeTeamId)?.url ?? "",
                        id,
                        ts,
                      );
                      draft.set(`${draft()}${draft() ? "\n" : ""}${link}\n`);
                    },
                    onReact: (ts, name, add) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      recents.push(name);
                      recentEmoji.set(recents.top(3));
                      session.send({ kind: "react", channel: id, ts, name, add });
                    },
                    onEdit: (ts, text) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      session.send({ kind: "edit", channel: id, ts, text });
                    },
                    onDelete: (ts) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      session.send({ kind: "delete", channel: id, ts });
                    },
                    onSave: (ts) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      session.send({ kind: "save", channel: id, ts });
                    },
                    onMarkUnread: (ts) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      session.send({ kind: "markUnread", channel: id, ts });
                    },
                    onCopyLink: () => {
                      store.apply({
                        update: { kind: "toast", text: "Link copied" },
                        teamId: "",
                      });
                    },
                    onForward: (ts, dest) => {
                      const id = ui().selectedChannelId;
                      if (!id) return;
                      const link = permalink(
                        ui().teams.find((t) => t.id === ui().activeTeamId)?.url ?? "",
                        id,
                        ts,
                      );
                      session.send({ kind: "send", channel: dest, text: link });
                      store.apply({
                        update: { kind: "toast", text: "Message forwarded" },
                        teamId: "",
                      });
                    },
                  }}
                />
                {space().thread ? (
                  <ThreadPanel
                    thread={() => space().thread!}
                    users={users}
                    channels={channels}
                    chatSize={() => settings().chatSize}
                    chatFont={() => settings().chatFont}
                    colors={colors}
                    pendingFiles={() => pendingFiles()}
                    onPendingChange={(p) => pendingFiles.set(p)}
                    onFileDrop={(uris) => {
                      void addPendingUris(paths, pendingFiles(), uris).then((next) =>
                        pendingFiles.set(next),
                      );
                    }}
                    onPickFiles={(picked) => {
                      void addPickedFiles(paths, pendingFiles(), picked).then((r) => {
                        pendingFiles.set(r.pending);
                        if (r.skipped > 0) {
                          store.apply({
                            update: {
                              kind: "toast",
                              text: `${r.skipped} file${r.skipped === 1 ? "" : "s"} too large to attach`,
                            },
                            teamId: "",
                          });
                        }
                      });
                    }}
                    onPasteFiles={(files, uris) => {
                      void (async () => {
                        let next = await addPendingUris(paths, pendingFiles(), uris);
                        for (const f of files) {
                          try {
                            const buf = await f.arrayBuffer();
                            const bytes = new Uint8Array(buf);
                            if (bytes.length === 0) continue;
                            const saved = await savePastedImage(paths, bytes, "png");
                            if (saved) next = addPendingPaths(next, [saved]);
                          } catch {
                            /* skip */
                          }
                        }
                        pendingFiles.set(next);
                      })();
                    }}
                    actions={{
                      selfId: () => space().selfId,
                      teamUrl: () =>
                        ui().teams.find((t) => t.id === ui().activeTeamId)?.url ?? "",
                      channels,
                      recentEmoji: () => recentEmoji(),
                      downloadFile: (url) => session.downloadFile(url),
                      onFileSaved: (p) => {
                        store.apply({
                          update: { kind: "toast", text: `Saved to ${p}` },
                          teamId: "",
                        });
                      },
                      onOpenThread: () => undefined,
                      onReact: (ts, name, add) => {
                        const thread = space().thread;
                        if (!thread) return;
                        recents.push(name);
                        recentEmoji.set(recents.top(3));
                        session.send({
                          kind: "react",
                          channel: thread.channel,
                          ts,
                          name,
                          add,
                        });
                      },
                      onEdit: (ts, text) => {
                        const thread = space().thread;
                        if (!thread) return;
                        session.send({
                          kind: "edit",
                          channel: thread.channel,
                          ts,
                          text,
                        });
                      },
                      onDelete: (ts) => {
                        const thread = space().thread;
                        if (!thread) return;
                        session.send({
                          kind: "delete",
                          channel: thread.channel,
                          ts,
                        });
                      },
                      onSave: (ts) => {
                        const thread = space().thread;
                        if (!thread) return;
                        session.send({
                          kind: "save",
                          channel: thread.channel,
                          ts,
                        });
                      },
                      onMarkUnread: () => undefined,
                      onCopyLink: () => {
                        store.apply({
                          update: { kind: "toast", text: "Link copied" },
                          teamId: "",
                        });
                      },
                      onForward: (ts, dest) => {
                        const thread = space().thread;
                        if (!thread) return;
                        const link = permalink(
                          ui().teams.find((t) => t.id === ui().activeTeamId)?.url ??
                            "",
                          thread.channel,
                          ts,
                        );
                        session.send({ kind: "send", channel: dest, text: link });
                        store.apply({
                          update: { kind: "toast", text: "Message forwarded" },
                          teamId: "",
                        });
                      },
                    }}
                    onClose={() => store.clearThread()}
                    onSend={(text) => {
                      const thread = space().thread;
                      if (!thread) return;
                      const files = pendingFiles();
                      if (files.length > 0) {
                        session.send({
                          kind: "upload",
                          channel: thread.channel,
                          text,
                          threadTs: thread.ts,
                          paths: files,
                        });
                        pendingFiles.set([]);
                        return;
                      }
                      session.send({
                        kind: "send",
                        channel: thread.channel,
                        text,
                        threadTs: thread.ts,
                      });
                    }}
                  />
                ) : null}
              </>
            )}
          </View>
        </ResizablePanel>
      </ResizablePanelGroup>

      <ConversationDetailsDialog
        channel={() => detailsFor()}
        details={() => space().details}
        users={users}
        colors={colors}
        onCopyId={(id) => {
          void Clipboard.writeText(id);
          store.apply({ update: { kind: "toast", text: "ID copied" }, teamId: "" });
        }}
        onClose={() => detailsFor.set(null)}
      />

      <ConversationSearchDialog
        channel={() => searchFor()}
        results={() => space().found}
        users={users}
        colors={colors}
        onSearch={(ch, query) => session.send({ kind: "search", channel: ch.id, query })}
        onOpenResult={(channelId) => {
          settingsOpen.set(false)
          topView.set("none")
          session.send({ kind: "open", channel: channelId })
        }}
        onClose={() => searchFor.set(null)}
      />

      <ManualCredentials
        open={() => ui().needManualReason != null && !manualDismissed()}
        reason={() => ui().needManualReason ?? "Paste Slack session credentials."}
        onSubmit={(url, token, cookie) => {
          session.send({ kind: "manual", url, token, cookie });
        }}
        onDismiss={() => manualDismissed.set(true)}
      />

      {toastVisible() ? (
        <View
          class="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-lg px-4 py-2 shadow-lg"
          style={{ backgroundColor: "#1D1C1D" }}
          testID="toast"
        >
          <Text class="text-[14px] text-white">{toastVisible()!}</Text>
        </View>
      ) : null}

      {ui().teams.length === 0 &&
      !ui().needManualReason &&
      space().connection === "connecting" ? (
        <View
          class="absolute left-1/2 top-4 -translate-x-1/2 rounded-full px-4 py-1.5"
          style={{ backgroundColor: colors().surface }}
          testID="status-banner"
        >
          <Text class="text-[13px]" style={{ color: colors().muted }}>
            Connecting…
          </Text>
        </View>
      ) : null}

      {manualDismissed() && ui().needManualReason ? (
        <View
          role="button"
          onPress={() => manualDismissed.set(false)}
          class="absolute bottom-6 right-6 rounded-lg px-4 py-2 shadow-lg"
          style={{ backgroundColor: colors().primary }}
          testID="reopen-sign-in"
        >
          <Text class="text-[14px] font-semibold" style={{ color: colors().onPrimary }}>
            Sign in
          </Text>
        </View>
      ) : null}
    </View>
  );
}

mount(App);
