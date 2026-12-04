/** Domain models — port of Zig `src/store/root.zig` types. */

export type ChannelKind = "channel" | "private" | "im" | "mpim";
export type SectionPlace = "none" | "starred" | "above" | "below";
export type SidebarMode = "all" | "active" | "unread" | "mentions";
export type NotifyMode = "everything" | "mentions" | "nothing";
export type ChannelOp =
  | "star"
  | "unstar"
  | "close"
  | "leave"
  | "notifyAll"
  | "notifyMentions"
  | "mute"
  | "unmute"
  | "newSection";
export type Connection = "connecting" | "online" | "offline";
export type FeedKind = "threads" | "drafts" | "saved";
export type TopView = "none" | "threads" | "huddles" | "drafts" | "saved";

export const TOP_NAV: TopView[] = ["threads", "huddles", "drafts", "saved"];

export function topViewLabel(v: TopView): string {
  switch (v) {
    case "threads":
      return "Threads";
    case "huddles":
      return "Huddles";
    case "drafts":
      return "Drafts & sent";
    case "saved":
      return "Saved";
    default:
      return "";
  }
}

export function topViewFeedKind(v: TopView): FeedKind | null {
  if (v === "threads") return "threads";
  if (v === "drafts") return "drafts";
  if (v === "saved") return "saved";
  return null;
}

/** Threads with unread replies, or drafts waiting to be sent — sidebar row is bold. */
export function topViewNeedsAttention(
  v: TopView,
  feeds: Partial<Record<FeedKind, FeedPage>>,
): boolean {
  const kind = topViewFeedKind(v);
  if (!kind) return false;
  const entries = feeds[kind]?.entries ?? [];
  for (const e of entries) {
    if (kind === "threads" && e.unread) return true;
    if (kind === "drafts" && e.note === "Draft") return true;
  }
  return false;
}

export function parseSidebarMode(value: string | null | undefined): SidebarMode {
  switch (value) {
    case null:
    case undefined:
    case "":
      return "all";
    case "hide_inactive_channels":
      return "active";
    case "show_mentions_only":
      return "mentions";
    case "hide_read_channels":
    case "hide_read_channels_unless_starred":
      return "unread";
    default:
      return "active";
  }
}

export function parseNotifyMode(value: string | null | undefined): NotifyMode {
  if (value === "everything") return "everything";
  if (value === "nothing") return "nothing";
  return "mentions";
}

export type User = {
  id: string;
  name: string;
  isBot: boolean;
  image: string;
  online: boolean;
  /** Slack status, e.g. `:palm_tree:` and "On vacation". */
  statusEmoji: string;
  statusText: string;
};

export type Team = { id: string; name: string; url: string };

export type Reaction = {
  name: string;
  count: number;
  mine: boolean;
  /** Reactor user ids (Slack history + live events). Used for who-reacted tooltips. */
  users: string[];
};

export type FileAttachment = {
  id: string;
  name: string;
  mimetype: string;
  link: string;
  url: string;
  thumb: string;
  thumbW: number;
  thumbH: number;
};

export type Message = {
  ts: string;
  user?: string | null;
  botName?: string | null;
  text: string;
  threadTs?: string | null;
  subtype?: string | null;
  reactions: Reaction[];
  replyCount: number;
  /** ts of the newest reply already counted in replyCount. */
  latestReply: string;
  files: FileAttachment[];
  hidden: boolean;
};

export function isThreadReply(m: Message): boolean {
  return m.threadTs != null && m.threadTs !== m.ts;
}

export type Typing = { user: string; atMs: number };

export type Channel = {
  id: string;
  name: string;
  kind: ChannelKind;
  userId?: string | null;
  messages: Message[];
  unread: boolean;
  mentions: number;
  latest: string;
  activity: string;
  hasOlder: boolean;
  historyLoaded: boolean;
  listed: boolean;
  dormant: boolean;
  section: string;
  place: SectionPlace;
  sectionRank: number;
};

export function shownInSidebar(ch: Channel, mode: SidebarMode): boolean {
  if (ch.unread || ch.mentions > 0) {
    return mode !== "mentions" || ch.mentions > 0;
  }
  if (!ch.listed) return false;
  switch (mode) {
    case "all":
      return true;
    case "active":
      return !ch.dormant;
    case "unread":
    case "mentions":
      return false;
  }
}

export type Thread = {
  channel: string;
  ts: string;
  messages: Message[];
  loaded: boolean;
};

export type FeedEntry = {
  channel: string;
  ts: string;
  threadTs: string;
  user: string;
  text: string;
  note: string;
  replyUser: string;
  replyText: string;
  unread: boolean;
};

export type FeedPage = { entries: FeedEntry[]; loaded: boolean };

/** What the details dialog shows about a conversation (Zig `DetailsInfo`). */
export type ConversationDetails = {
  channel: string;
  topic: string;
  purpose: string;
  creator: string;
  /** Unix seconds; 0 when unknown. */
  created: number;
  members: number;
  /** A DM peer's time zone label. */
  timezone: string;
  /** A DM peer's status text. */
  status: string;
};

/** One search over a conversation; `query` is the text as Slack received it. */
export type SearchResults = {
  channel: string;
  query: string;
  entries: FeedEntry[];
};

export type ChannelNotify = {
  desktop?: NotifyMode | null;
  muted: boolean;
  mutedUntil: number;
  quietBroadcast: boolean;
};

export type NotifyPrefs = {
  desktop: NotifyMode;
  group: NotifyMode;
  keywords: string;
  hideText: boolean;
  channels: Record<string, ChannelNotify>;
};

export const emptyNotify: NotifyPrefs = {
  desktop: "mentions",
  group: "everything",
  keywords: "",
  hideText: false,
  channels: {},
};

export function isMuted(prefs: NotifyPrefs, channelId: string, nowSecs: number): boolean {
  const own = prefs.channels[channelId];
  if (!own) return false;
  return own.muted && (own.mutedUntil === 0 || nowSecs < own.mutedUntil);
}

export function notifyModeFor(prefs: NotifyPrefs, channel: Channel): NotifyMode {
  const own = prefs.channels[channel.id];
  return own?.desktop ?? (channel.kind === "mpim" ? prefs.group : prefs.desktop);
}

export function channelTitle(channel: Channel | null | undefined, users: Record<string, User>): string {
  if (!channel) return "Lax";
  switch (channel.kind) {
    case "im":
      return users[channel.userId ?? ""]?.name ?? channel.name;
    case "mpim":
      return channel.name;
    case "channel":
    case "private":
      return `#${channel.name}`;
  }
}

export function displayName(
  channel: Channel,
  users: Record<string, User>,
  selfId: string,
): string {
  switch (channel.kind) {
    case "im": {
      const user = users[channel.userId ?? ""];
      if (!user) return channel.name;
      if (user.id === selfId) return `${user.name} (you)`;
      return user.name;
    }
    case "mpim":
      return channel.name;
    case "channel":
    case "private":
      return `# ${channel.name}`;
  }
}

export function tsClose(a: string, b: string): boolean {
  const x = tsSecs(a);
  const y = tsSecs(b);
  if (x == null || y == null) return false;
  return Math.abs(x - y) <= 300;
}

export function tsSecs(ts: string): number | null {
  const dot = ts.indexOf(".");
  const n = parseInt(dot < 0 ? ts : ts.slice(0, dot), 10);
  return Number.isFinite(n) ? n : null;
}

export function formatClock(ts: string, fallback?: string): string {
  const secs = tsSecs(ts);
  if (secs == null) return fallback ?? ts;
  const d = new Date(secs * 1000);
  const mm = d.getMinutes() < 10 ? `0${d.getMinutes()}` : String(d.getMinutes());
  return `${d.getHours()}:${mm}`;
}

export function permalink(teamUrl: string, channelId: string, ts: string): string {
  const base = teamUrl.replace(/\/+$/, "");
  const p = ts.replaceAll(".", "");
  return base
    ? `${base}/archives/${channelId}/p${p}`
    : `https://app.slack.com/archives/${channelId}/p${p}`;
}

export const maxMessagesPerChannel = 1000;
export const typingMs = 5000;

export function emptyChannel(partial: Partial<Channel> & Pick<Channel, "id" | "name" | "kind">): Channel {
  return {
    messages: [],
    unread: false,
    mentions: 0,
    latest: "",
    activity: "",
    hasOlder: false,
    historyLoaded: false,
    listed: true,
    dormant: false,
    section: "",
    place: "none",
    sectionRank: 0,
    userId: null,
    ...partial,
  };
}

export function emptyMessage(partial: Partial<Message> & Pick<Message, "ts">): Message {
  return {
    text: "",
    reactions: [],
    replyCount: 0,
    latestReply: "",
    files: [],
    hidden: false,
    ...partial,
  };
}
