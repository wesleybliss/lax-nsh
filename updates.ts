import type {
  Channel,
  ChannelNotify,
  ConversationDetails,
  Connection,
  FeedEntry,
  FeedKind,
  FileAttachment,
  Message,
  NotifyPrefs,
  SearchResults,
  SectionPlace,
  SidebarMode,
  Team,
  User,
} from "./models";

export type UnreadInfo = {
  id: string;
  hasUnreads: boolean;
  mentions: number;
  latest: string;
};

export type Update =
  | { kind: "self"; userId: string; teamName: string }
  | { kind: "channels"; channels: Channel[] }
  | { kind: "users"; users: User[] }
  | { kind: "history"; channel: string; messages: Message[]; hasMore: boolean; older: boolean }
  | { kind: "threadOpen"; channel: string; threadTs: string }
  | { kind: "threadHistory"; channel: string; threadTs: string; messages: Message[] }
  | { kind: "threadMessage"; channel: string; threadTs: string; message: Message }
  | { kind: "replyCount"; channel: string; ts: string; count: number; latestReply?: string }
  | { kind: "reaction"; channel: string; ts: string; name: string; user: string; added: boolean }
  | { kind: "typing"; channel: string; user: string; atMs: number }
  | { kind: "presence"; users: string[]; active: boolean }
  | { kind: "message"; channel: string; message: Message }
  | {
      kind: "edited";
      channel: string;
      ts: string;
      text: string;
      files: FileAttachment[];
      replyCount?: number;
      latestReply?: string;
    }
  | { kind: "deleted"; channel: string; ts: string; threadTs?: string | null }
  | { kind: "marked"; channel: string; ts: string; unread?: number | null; mentions?: number | null }
  | { kind: "unreads"; items: UnreadInfo[] }
  | { kind: "left"; channel: string }
  | { kind: "channelPlace"; channel: string; place: SectionPlace }
  | { kind: "sidebarMode"; mode: SidebarMode }
  | { kind: "notify"; prefs: NotifyPrefs }
  | { kind: "feed"; feedKind: FeedKind; entries: FeedEntry[] }
  | { kind: "details"; details: ConversationDetails }
  | { kind: "found"; results: SearchResults }
  | { kind: "teams"; list: Team[]; active: string }
  | { kind: "needManual"; reason: string }
  | { kind: "manualDone" }
  | { kind: "connection"; connection: Connection }
  | { kind: "status"; text: string }
  | { kind: "toast"; text: string };

export type StoreItem = { update: Update; teamId: string };

export function item(update: Update, teamId = ""): StoreItem {
  return { update, teamId };
}

export type { ChannelNotify };
