/** Desktop notifications — port of Zig `src/ui/notify.zig` + store wantsNotice. */
import { Notifications } from "nsh";
import { run } from "process";
import {
  channelTitle,
  isMuted,
  notifyModeFor,
  tsSecs,
  type Channel,
  type Message,
  type NotifyPrefs,
  type User,
} from "../models";
import { renderMrkdwn } from "../slack/mrkdwn";

export type Notice = {
  team: string;
  channel: string;
  title: string;
  user: string;
  text: string;
  threadTs: string;
  hideText: boolean;
};

const MAX_BODY = 240;
export const MAX_NOTICES = 50;

const ALLOWED_SUBTYPES = new Set([
  "bot_message",
  "file_share",
  "thread_broadcast",
  "me_message",
]);

function hasKeyword(keywords: string, text: string): boolean {
  for (const raw of keywords.split(",")) {
    const word = raw.trim();
    if (word && text.toLowerCase().includes(word.toLowerCase())) return true;
  }
  return false;
}

function broadcastsToMe(text: string): boolean {
  return (
    text.includes("<!here") ||
    text.includes("<!channel") ||
    text.includes("<!everyone")
  );
}

function directlyMentioned(selfId: string, text: string): boolean {
  if (!selfId) return false;
  return text.includes(`<@${selfId}`);
}

/** Whether Slack notify prefs call for a desktop notice for this message. */
export function wantsNotice(
  prefs: NotifyPrefs,
  channel: Channel,
  message: Message,
  selfId: string,
): boolean {
  if (message.user && message.user === selfId) return false;
  if (message.subtype && !ALLOWED_SUBTYPES.has(message.subtype)) return false;
  if (channel.kind === "im" && channel.userId === selfId) return false;
  const now = tsSecs(message.ts) ?? Math.floor(Date.now() / 1000);
  if (isMuted(prefs, channel.id, now)) return false;
  const mode = notifyModeFor(prefs, channel);
  if (mode === "nothing") return false;
  if (mode === "everything") return true;
  // mentions mode
  if (channel.kind === "im") return true;
  if (directlyMentioned(selfId, message.text)) return true;
  const own = prefs.channels[channel.id];
  if (!own?.quietBroadcast && broadcastsToMe(message.text)) return true;
  return hasKeyword(prefs.keywords, message.text);
}

export function buildNotice(
  teamName: string,
  channel: Channel,
  message: Message,
  users: Record<string, User>,
  prefs: NotifyPrefs,
): Notice {
  return {
    team: teamName,
    channel: channel.id,
    title: channelTitle(channel, users),
    user: message.user ?? "",
    text: message.text,
    threadTs: message.threadTs ?? "",
    hideText: prefs.hideText,
  };
}

function clip(text: string): string {
  if (text.length <= MAX_BODY) return text;
  return text.slice(0, MAX_BODY);
}

function escapeMarkup(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function noticeBody(
  n: Notice,
  users: Record<string, User>,
  resolveUser: (id: string) => string | null | undefined = (id) => users[id]?.name,
  resolveChannel: (id: string) => string | null | undefined = () => null,
): string {
  if (n.hideText) return "New message";
  const plain = renderMrkdwn(n.text, resolveUser, resolveChannel).text.trim();
  const clipped = clip(plain);
  const group = n.title.startsWith("#") || n.title.includes(",");
  if (!group || !n.user) return clipped;
  const who = users[n.user]?.name ?? n.user;
  return `${who}: ${clipped}`;
}

async function notifySend(title: string, body: string): Promise<void> {
  try {
    await run(
      "notify-send",
      [
        "--app-name=Lax",
        "--icon=com.gammagamma.lax",
        "--",
        title,
        escapeMarkup(body),
      ],
      { timeoutMs: 3000 },
    );
  } catch {
    /* best effort */
  }
}

let permissionAsked = false;

/** Show one desktop notification (NSH Notifications, fallback notify-send). */
export async function sendDesktopNotice(title: string, body: string): Promise<void> {
  try {
    if (!permissionAsked) {
      permissionAsked = true;
      const perm = await Notifications.permission();
      if (perm === "default") await Notifications.requestPermission();
    }
    const ok = await Notifications.show({
      id: `lax-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title,
      body,
    });
    if (ok) return;
  } catch {
    /* fall through */
  }
  await notifySend(title, body);
}
