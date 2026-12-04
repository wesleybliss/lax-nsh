import {
  emptyMessage,
  type FileAttachment,
  type Message,
} from "../models";
import { arr, asObj, boolVal, intVal, obj, str, type JsonMap } from "./api";

export type SlackEvent =
  | { kind: "hello" }
  | { kind: "message"; message: Message; channel: string }
  | {
      kind: "changed";
      channel: string;
      ts: string;
      text: string;
      files: FileAttachment[];
      replyCount?: number;
      latestReply?: string;
    }
  | { kind: "deleted"; channel: string; ts: string; threadTs: string | null }
  | { kind: "replyCount"; channel: string; ts: string; count: number; latestReply: string }
  | { kind: "typing"; channel: string; user: string; threadTs: string | null }
  | { kind: "marked"; channel: string; ts: string; unread: number | null; mentions: number | null }
  | { kind: "reaction"; added: boolean; user: string; name: string; channel: string; ts: string }
  | { kind: "presence"; state: string; users: string[] }
  | { kind: "userInvalidated"; user: string }
  | { kind: "pong"; replyTo: number }
  | { kind: "reconnectUrl" }
  | { kind: "unknown"; type: string };

export function parseFiles(o: JsonMap): FileAttachment[] {
  return arr(o, "files")
    .map((el) => {
      const f = asObj(el);
      if (!f) return null;
      return {
        id: str(f, "id") || "",
        name: str(f, "name") || str(f, "title") || "",
        mimetype: str(f, "mimetype") || "",
        link: str(f, "permalink") || "",
        url: str(f, "url_private") || str(f, "url_private_download") || "",
        thumb: str(f, "thumb_360") || str(f, "thumb_160") || "",
        thumbW: intVal(f, "thumb_360_w") ?? intVal(f, "thumb_160_w") ?? 0,
        thumbH: intVal(f, "thumb_360_h") ?? intVal(f, "thumb_160_h") ?? 0,
      };
    })
    .filter((x): x is FileAttachment => x != null);
}

function botName(o: JsonMap): string | null {
  return str(o, "username") || str(obj(o, "bot_profile"), "name");
}

function parseMessageEvent(o: JsonMap): SlackEvent {
  switch (str(o, "subtype")) {
    case "message_changed": {
      const inner = obj(o, "message");
      if (!inner) return { kind: "unknown", type: "message_changed" };
      return {
        kind: "changed",
        channel: str(o, "channel") || "",
        ts: str(inner, "ts") || "",
        text: str(inner, "text") || "",
        files: parseFiles(inner),
        replyCount: intVal(inner, "reply_count") ?? undefined,
        latestReply: str(inner, "latest_reply") ?? undefined,
      };
    }
    case "message_replied": {
      const inner = obj(o, "message");
      if (!inner) return { kind: "unknown", type: "message_replied" };
      return {
        kind: "replyCount",
        channel: str(o, "channel") || "",
        ts: str(inner, "ts") || "",
        count: intVal(inner, "reply_count") ?? 0,
        latestReply: str(inner, "latest_reply") || "",
      };
    }
    case "message_deleted":
      return {
        kind: "deleted",
        channel: str(o, "channel") || "",
        ts: str(o, "deleted_ts") || "",
        threadTs: str(obj(o, "previous_message"), "thread_ts"),
      };
  }
  const msg = emptyMessage({
    ts: str(o, "ts") || "",
    user: str(o, "user") || str(o, "bot_id"),
    botName: botName(o),
    text: str(o, "text") || "",
    threadTs: str(o, "thread_ts"),
    subtype: str(o, "subtype"),
    replyCount: intVal(o, "reply_count") ?? 0,
    latestReply: str(o, "latest_reply") || "",
    files: parseFiles(o),
    hidden: boolVal(o, "hidden") === true,
  });
  return { kind: "message", message: msg, channel: str(o, "channel") || "" };
}

export function parseEvent(frame: string): SlackEvent {
  let root: JsonMap;
  try {
    root = JSON.parse(frame) as JsonMap;
  } catch {
    return { kind: "unknown", type: "bad_frame" };
  }
  const kind = str(root, "type");
  if (!kind) return { kind: "unknown", type: "missing_type" };
  switch (kind) {
    case "hello":
      return { kind: "hello" };
    case "reconnect_url":
      return { kind: "reconnectUrl" };
    case "pong":
      return { kind: "pong", replyTo: intVal(root, "reply_to") ?? 0 };
    case "user_typing":
      return {
        kind: "typing",
        channel: str(root, "channel") || "",
        user: str(root, "user") || "",
        threadTs: str(root, "thread_ts"),
      };
    case "presence_change": {
      const users =
        str(root, "user") != null
          ? [str(root, "user")!]
          : arr(root, "users").map((e) => String(e));
      return { kind: "presence", state: str(root, "presence") || "", users };
    }
    case "user_invalidated":
      return { kind: "userInvalidated", user: str(root, "user") || "" };
    case "im_marked":
    case "channel_marked":
    case "group_marked":
    case "mpim_marked":
      return {
        kind: "marked",
        channel: str(root, "channel") || "",
        ts: str(root, "ts") || "",
        unread: intVal(root, "unread_count_display"),
        mentions: intVal(root, "mention_count") ?? intVal(root, "mention_count_display"),
      };
    case "reaction_added":
    case "reaction_removed": {
      const item = obj(root, "item");
      return {
        kind: "reaction",
        added: kind === "reaction_added",
        user: str(root, "user") || "",
        name: str(root, "reaction") || "",
        channel: str(item, "channel") || "",
        ts: str(item, "ts") || "",
      };
    }
    case "message":
      return parseMessageEvent(root);
    default:
      return { kind: "unknown", type: kind };
  }
}
