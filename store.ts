import { signal, type Signal } from "nsh";
import {
  emptyNotify,
  isThreadReply,
  maxMessagesPerChannel,
  typingMs,
  type Channel,
  type ConversationDetails,
  type FeedKind,
  type FeedPage,
  type Message,
  type NotifyPrefs,
  type Reaction,
  type SearchResults,
  type SidebarMode,
  type Team,
  type Thread,
  type Typing,
  type User,
  type Connection,
} from "./models";
import type { StoreItem, UnreadInfo, Update } from "./updates";
import {
  buildNotice,
  MAX_NOTICES,
  wantsNotice,
  type Notice,
} from "./ui/notify";

export type { Notice };

export type WorkspaceState = {
  selfId: string;
  teamName: string;
  users: Record<string, User>;
  channels: Channel[];
  /** Per channel, kept out of `channels` so typing events don't touch messages or rows. */
  typing: Record<string, Typing[]>;
  thread: Thread | null;
  connection: Connection;
  status: string;
  lastSelected: string;
  sidebarMode: SidebarMode;
  notify: NotifyPrefs;
  feeds: Partial<Record<FeedKind, FeedPage>>;
  /** The conversation details last asked for. */
  details: ConversationDetails | null;
  /** The last in-conversation search's results. */
  found: SearchResults | null;
};

export type UiState = {
  teams: Team[];
  activeTeamId: string;
  spaces: Record<string, WorkspaceState>;
  selectedChannelId: string | null;
  needManualReason: string | null;
  toast: string | null;
  notices: Notice[];
};

export const emptySpace = (): WorkspaceState => ({
  selfId: "",
  teamName: "",
  users: {},
  channels: [],
  typing: {},
  thread: null,
  connection: "connecting",
  status: "",
  lastSelected: "",
  sidebarMode: "active",
  notify: emptyNotify,
  feeds: {},
  details: null,
  found: null,
});

export const emptyUi = (): UiState => ({
  teams: [],
  activeTeamId: "",
  spaces: {},
  selectedChannelId: null,
  needManualReason: null,
  toast: null,
  notices: [],
});

export function spaceOf(ui: UiState): WorkspaceState {
  return ui.spaces[ui.activeTeamId] ?? emptySpace();
}

export function selectedChannel(ui: UiState): Channel | null {
  const id = ui.selectedChannelId;
  if (!id) return null;
  return spaceOf(ui).channels.find((c) => c.id === id) ?? null;
}

function maxTs(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

function upsertInList(list: Message[], message: Message): Message[] {
  const idx = list.findIndex((m) => m.ts === message.ts);
  if (idx < 0) return [...list, message].sort((a, b) => a.ts.localeCompare(b.ts));
  const next = [...list];
  next[idx] = message;
  return next;
}

function mergeHistory(ch: Channel, u: Extract<Update, { kind: "history" }>): Channel {
  let merged: Message[];
  if (u.older) {
    const byTs = new Map<string, Message>();
    for (const m of [...u.messages, ...ch.messages]) byTs.set(m.ts, m);
    merged = [...byTs.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  } else {
    merged = [...u.messages].sort((a, b) => a.ts.localeCompare(b.ts));
  }
  const clipped =
    merged.length > maxMessagesPerChannel
      ? merged.slice(merged.length - maxMessagesPerChannel)
      : merged;
  return {
    ...ch,
    messages: clipped,
    historyLoaded: true,
    hasOlder: u.hasMore || (u.older && ch.hasOlder),
    latest: clipped.length === 0 ? ch.latest : clipped[clipped.length - 1].ts,
  };
}

function upsertMessage(ch: Channel, message: Message): Channel {
  if (message.hidden || isThreadReply(message)) {
    if (isThreadReply(message)) {
      return {
        ...ch,
        // Our own reply arrives twice (REST result, then the socket echo):
        // only a reply newer than the last counted one bumps the parent.
        messages: ch.messages.map((m) =>
          m.ts === message.threadTs && message.ts > m.latestReply
            ? { ...m, replyCount: m.replyCount + 1, latestReply: message.ts }
            : m,
        ),
      };
    }
    return ch;
  }
  const messages = upsertInList(ch.messages, message);
  const clipped =
    messages.length > maxMessagesPerChannel
      ? messages.slice(messages.length - maxMessagesPerChannel)
      : messages;
  return {
    ...ch,
    messages: clipped,
    latest: maxTs(ch.latest, message.ts),
    unread: true,
    listed: true,
  };
}

function applyReaction(
  m: Message,
  u: Extract<Update, { kind: "reaction" }>,
  selfId: string,
): Message {
  const mine = u.user === selfId;
  const existing = [...m.reactions];
  const i = existing.findIndex((r) => r.name === u.name);
  if (u.added) {
    if (i < 0) {
      existing.push({ name: u.name, count: 1, mine, users: [u.user] });
    } else {
      const prev = existing[i]!;
      const users = prev.users.includes(u.user) ? prev.users : [...prev.users, u.user];
      existing[i] = {
        ...prev,
        count: Math.max(prev.count + 1, users.length),
        mine: prev.mine || mine,
        users,
      };
    }
  } else if (i >= 0) {
    const prev = existing[i]!;
    const users = prev.users.filter((id) => id !== u.user);
    const next = Math.max(0, prev.count - 1);
    if (next <= 0 && users.length === 0) existing.splice(i, 1);
    else
      existing[i] = {
        ...prev,
        count: Math.max(next, users.length),
        mine: mine ? false : prev.mine,
        users,
      };
  }
  return { ...m, reactions: existing };
}

function applyToSpace(space: WorkspaceState, u: Update, selfId: string): WorkspaceState {
  switch (u.kind) {
    case "self":
      return { ...space, selfId: u.userId, teamName: u.teamName };
    case "channels": {
      const existing = new Map(space.channels.map((c) => [c.id, c]));
      const merged = u.channels.map((incoming) => {
        const old = existing.get(incoming.id);
        if (!old) return incoming;
        return {
          ...incoming,
          messages: old.messages,
          historyLoaded: old.historyLoaded,
          hasOlder: old.hasOlder,
          unread: old.unread || incoming.unread,
          mentions: Math.max(old.mentions, incoming.mentions),
        };
      });
      return { ...space, channels: merged };
    }
    case "users": {
      const users = { ...space.users };
      // A refreshed profile doesn't know presence: keep what events told us
      for (const user of u.users) {
        users[user.id] = { ...user, online: user.online || (users[user.id]?.online ?? false) };
      }
      return { ...space, users };
    }
    case "history":
      return {
        ...space,
        channels: space.channels.map((ch) => (ch.id !== u.channel ? ch : mergeHistory(ch, u))),
      };
    case "message": {
      const channels = space.channels.map((ch) =>
        ch.id !== u.channel ? ch : upsertMessage(ch, u.message),
      );
      let thread = space.thread;
      if (
        thread &&
        thread.channel === u.channel &&
        (u.message.threadTs === thread.ts || u.message.ts === thread.ts)
      ) {
        thread = { ...thread, messages: upsertInList(thread.messages, u.message) };
      }
      return { ...space, channels, thread };
    }
    case "edited": {
      const edit = (m: Message): Message =>
        m.ts !== u.ts
          ? m
          : {
              ...m,
              text: u.text,
              files: u.files.length === 0 ? m.files : u.files,
              // Absolute server values win
              replyCount: u.replyCount ?? m.replyCount,
              latestReply: u.latestReply ?? m.latestReply,
            };
      return {
        ...space,
        channels: space.channels.map((ch) =>
          ch.id !== u.channel ? ch : { ...ch, messages: ch.messages.map(edit) },
        ),
        thread:
          space.thread?.channel === u.channel
            ? { ...space.thread, messages: space.thread.messages.map(edit) }
            : space.thread,
      };
    }
    case "deleted": {
      const reply = !!u.threadTs && u.threadTs !== u.ts;
      const t = space.thread;
      return {
        ...space,
        channels: space.channels.map((ch) => {
          if (ch.id !== u.channel) return ch;
          const messages = ch.messages
            .filter((m) => m.ts !== u.ts)
            .map((m) =>
              reply && m.ts === u.threadTs
                ? { ...m, replyCount: Math.max(0, m.replyCount - 1) }
                : m,
            );
          return { ...ch, messages };
        }),
        thread:
          t?.channel === u.channel
            ? {
                ...t,
                messages: t.messages
                  .filter((m) => m.ts !== u.ts)
                  .map((m) =>
                    reply && m.ts === u.threadTs
                      ? { ...m, replyCount: Math.max(0, m.replyCount - 1) }
                      : m,
                  ),
              }
            : t,
      };
    }
    case "reaction": {
      const sid = selfId || space.selfId;
      return {
        ...space,
        channels: space.channels.map((ch) => {
          if (ch.id !== u.channel) return ch;
          return {
            ...ch,
            messages: ch.messages.map((m) => (m.ts !== u.ts ? m : applyReaction(m, u, sid))),
          };
        }),
      };
    }
    case "typing": {
      const typing = [
        ...(space.typing[u.channel] ?? []).filter((t) => t.user !== u.user),
        { user: u.user, atMs: u.atMs },
      ].filter((t) => t.atMs + typingMs > u.atMs);
      return { ...space, typing: { ...space.typing, [u.channel]: typing } };
    }
    case "presence": {
      const changed = u.users.filter((id) => {
        const user = space.users[id];
        return user && user.online !== u.active;
      })
      // Keep `users` identity when nothing changed so rows don't rebuild.
      if (changed.length === 0) return space;
      const users = { ...space.users };
      for (const id of changed) users[id] = { ...users[id]!, online: u.active };
      return { ...space, users };
    }
    case "marked":
      return {
        ...space,
        channels: space.channels.map((ch) => {
          if (ch.id !== u.channel) return ch;
          return {
            ...ch,
            unread: (u.unread ?? 0) > 0,
            mentions: u.mentions ?? ch.mentions,
          };
        }),
      };
    case "unreads": {
      const map = new Map(u.items.map((i) => [i.id, i]));
      return {
        ...space,
        channels: space.channels.map((ch) => {
          const info = map.get(ch.id);
          if (ch.kind === "im" || ch.kind === "mpim") {
            if (!info) return { ...ch, listed: false };
            return {
              ...ch,
              listed: true,
              unread: info.hasUnreads,
              mentions: info.mentions,
              activity: info.latest || ch.activity,
            };
          }
          if (!info) return ch;
          return {
            ...ch,
            unread: info.hasUnreads,
            mentions: info.mentions,
            activity: info.latest || ch.activity,
            listed: true,
          };
        }),
      };
    }
    case "left":
      return { ...space, channels: space.channels.filter((c) => c.id !== u.channel) };
    case "channelPlace":
      return {
        ...space,
        channels: space.channels.map((ch) =>
          ch.id !== u.channel ? ch : { ...ch, place: u.place },
        ),
      };
    case "sidebarMode":
      return { ...space, sidebarMode: u.mode };
    case "notify":
      return { ...space, notify: u.prefs };
    case "feed":
      return {
        ...space,
        feeds: { ...space.feeds, [u.feedKind]: { entries: u.entries, loaded: true } },
      };
    case "details":
      return { ...space, details: u.details };
    case "found":
      return { ...space, found: u.results };
    case "threadOpen":
      return {
        ...space,
        thread: { channel: u.channel, ts: u.threadTs, messages: [], loaded: false },
      };
    case "threadHistory":
      return {
        ...space,
        thread: {
          channel: u.channel,
          ts: u.threadTs,
          messages: u.messages,
          loaded: true,
        },
      };
    case "threadMessage": {
      const t = space.thread;
      if (!t || t.channel !== u.channel || t.ts !== u.threadTs) return space;
      return { ...space, thread: { ...t, messages: upsertInList(t.messages, u.message) } };
    }
    case "replyCount":
      return {
        ...space,
        channels: space.channels.map((ch) => {
          if (ch.id !== u.channel) return ch;
          return {
            ...ch,
            messages: ch.messages.map((m) =>
              m.ts !== u.ts
                ? m
                : {
                    ...m,
                    replyCount: u.count,
                    // Keeps a later echo of the same reply from counting again
                    latestReply: maxTs(m.latestReply, u.latestReply ?? ""),
                  },
            ),
          };
        }),
      };
    case "connection":
      return { ...space, connection: u.connection };
    case "status":
      return { ...space, status: u.text };
    default:
      return space;
  }
}

function applyItem(ui: UiState, item: StoreItem): UiState {
  const teamHint = item.teamId || ui.activeTeamId;
  const u = item.update;
  if (u.kind === "teams") {
    const last = ui.spaces[u.active]?.lastSelected;
    return {
      ...ui,
      teams: u.list,
      activeTeamId: u.active,
      selectedChannelId: last ? last : ui.selectedChannelId,
    };
  }
  if (u.kind === "needManual") return { ...ui, needManualReason: u.reason };
  if (u.kind === "manualDone") return { ...ui, needManualReason: null };
  if (u.kind === "toast") return { ...ui, toast: u.text };

  const team = teamHint;
  if (!team) return ui;
  const space = ui.spaces[team] ?? emptySpace();
  const next = applyToSpace(space, u, ui.spaces[ui.activeTeamId]?.selfId ?? "");
  const spaces = { ...ui.spaces, [team]: next };
  let selected = ui.selectedChannelId;
  if (u.kind === "left" && selected === u.channel) {
    const fallback = next.lastSelected;
    if (fallback !== u.channel && next.channels.some((c) => c.id === fallback)) {
      selected = fallback;
    } else {
      selected = next.channels[0]?.id ?? null;
    }
  }
  if (!selected && next.channels.length > 0) {
    selected =
      next.lastSelected ||
      [...next.channels].sort((a, b) => a.name.localeCompare(b.name))[0].id;
  }

  let notices = ui.notices;
  if (u.kind === "message") {
    const ch = next.channels.find((c) => c.id === u.channel);
    if (ch && wantsNotice(next.notify, ch, u.message, next.selfId)) {
      const n = buildNotice(next.teamName, ch, u.message, next.users, next.notify);
      notices = [...notices, n].slice(-MAX_NOTICES);
    }
  }

  return {
    ...ui,
    spaces,
    selectedChannelId: selected,
    activeTeamId: ui.activeTeamId || team,
    notices,
  };
}

export class Store {
  readonly state: Signal<UiState>;

  constructor(initial: UiState = emptyUi()) {
    this.state = signal(initial);
  }

  get ui(): UiState {
    return this.state();
  }

  selectChannel(id: string | null) {
    this.state.update((ui) => {
      let spaces = ui.spaces;
      const team = ui.activeTeamId;
      if (team && id) {
        const space = ui.spaces[team] ?? emptySpace();
        spaces = { ...ui.spaces, [team]: { ...space, lastSelected: id, thread: null } };
      }
      return { ...ui, selectedChannelId: id, spaces };
    });
  }

  clearThread() {
    this.state.update((ui) => {
      const team = ui.activeTeamId;
      if (!team) return ui;
      const space = ui.spaces[team];
      if (!space) return ui;
      return { ...ui, spaces: { ...ui.spaces, [team]: { ...space, thread: null } } };
    });
  }

  /** Forget the last search, so a reopened dialog starts empty. */
  clearFound() {
    this.state.update((ui) => {
      const team = ui.activeTeamId;
      const space = ui.spaces[team];
      if (!space || !space.found) return ui;
      return { ...ui, spaces: { ...ui.spaces, [team]: { ...space, found: null } } };
    });
  }

  clearToast() {
    this.state.update((ui) => ({ ...ui, toast: null }));
  }

  clearNotices() {
    this.state.update((ui) => ({ ...ui, notices: [] }));
  }

  /** Locally clear unread for the open channel (Zig afterUpdates). */
  clearChannelUnread(channelId: string) {
    this.state.update((ui) => {
      const team = ui.activeTeamId;
      const space = ui.spaces[team];
      if (!space) return ui;
      return {
        ...ui,
        spaces: {
          ...ui.spaces,
          [team]: {
            ...space,
            channels: space.channels.map((ch) =>
              ch.id === channelId ? { ...ch, unread: false, mentions: 0 } : ch,
            ),
          },
        },
      };
    });
  }

  apply(item: StoreItem) {
    this.state.update((ui) => applyItem(ui, item));
  }
}

export type { Reaction, UnreadInfo };
