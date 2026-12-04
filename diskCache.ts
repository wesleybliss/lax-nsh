/** Disk cache — port of Zig `src/store/cache.zig` (`~/.cache/lax`). */
import { readFile, rename, writeFile } from "fs/promises";
import * as path from "path";
import {
  emptyChannel,
  emptyMessage,
  type Channel,
  type ChannelKind,
  type FileAttachment,
  type Message,
  type SectionPlace,
  type SidebarMode,
  type Team,
  type User,
} from "./models";
import type { LaxPaths } from "./paths";
import type { Store } from "./store";

export const KEEP_MESSAGES = 25;
const VERSION = 1;

type FReaction = { name: string; count: number; mine?: boolean; users?: string[] };
type FMessage = {
  ts: string;
  user?: string | null;
  text?: string;
  thread_ts?: string | null;
  subtype?: string | null;
  reply_count?: number;
  latest_reply?: string;
  bot_name?: string | null;
  hidden?: boolean;
  files?: FileAttachment[];
  reactions?: FReaction[];
};
type FChannel = {
  id: string;
  name?: string;
  kind: ChannelKind;
  user_id?: string | null;
  dormant?: boolean;
  section?: string;
  place?: SectionPlace;
  section_rank?: number;
  listed?: boolean;
  activity?: string;
  messages?: FMessage[];
};
type FTeamFile = {
  version?: number;
  self_id?: string;
  team_name?: string;
  sidebar_mode?: SidebarMode;
  last_selected?: string;
  users?: Array<{
    id: string;
    name: string;
    is_bot?: boolean;
    image?: string;
    online?: boolean;
    status_emoji?: string;
    status_text?: string;
  }>;
  channels?: FChannel[];
};
type FTeams = {
  version?: number;
  active?: string;
  teams?: Array<{ id: string; name: string; url: string }>;
};

async function atomicWrite(filePath: string, data: string): Promise<void> {
  const tmp = `${filePath}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, filePath);
}

export function toFMessage(m: Message): FMessage {
  return {
    ts: m.ts,
    user: m.user,
    text: m.text,
    thread_ts: m.threadTs,
    subtype: m.subtype,
    reply_count: m.replyCount,
    latest_reply: m.latestReply,
    bot_name: m.botName,
    hidden: m.hidden,
    files: m.files,
    reactions: m.reactions.map((r) => ({
      name: r.name,
      count: r.count,
      mine: r.mine,
      users: r.users,
    })),
  };
}

export function fromFMessage(m: FMessage): Message {
  return emptyMessage({
    ts: m.ts,
    user: m.user,
    text: m.text ?? "",
    threadTs: m.thread_ts,
    subtype: m.subtype,
    replyCount: m.reply_count ?? 0,
    latestReply: m.latest_reply ?? "",
    botName: m.bot_name,
    hidden: m.hidden ?? false,
    files: m.files ?? [],
    reactions: (m.reactions ?? []).map((r) => ({
      name: r.name,
      count: r.count,
      mine: !!r.mine,
      users: r.users ?? [],
    })),
  });
}

export async function saveDiskCache(paths: LaxPaths, store: Store): Promise<void> {
  const ui = store.ui;
  const space = ui.spaces[ui.activeTeamId];
  if (!ui.activeTeamId || !space || space.channels.length === 0) return;
  await paths.ensureCacheDir();
  const teamsDoc: FTeams = {
    version: VERSION,
    active: ui.activeTeamId,
    teams: ui.teams.map((t) => ({ id: t.id, name: t.name, url: t.url })),
  };
  await atomicWrite(path.join(paths.cacheRoot, "teams.json"), JSON.stringify(teamsDoc));

  const channels: FChannel[] = space.channels.map((c) => {
    const from = Math.max(0, c.messages.length - KEEP_MESSAGES);
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      user_id: c.userId,
      dormant: c.dormant,
      section: c.section,
      place: c.place,
      section_rank: c.sectionRank,
      listed: c.listed,
      activity: c.activity || c.latest,
      messages: c.messages.slice(from).map(toFMessage),
    };
  });
  const users = Object.values(space.users).map((u) => ({
    id: u.id,
    name: u.name,
    is_bot: u.isBot,
    image: u.image,
    online: u.online,
    status_emoji: u.statusEmoji,
    status_text: u.statusText,
  }));
  const teamDoc: FTeamFile = {
    version: VERSION,
    self_id: space.selfId,
    team_name: space.teamName,
    sidebar_mode: space.sidebarMode,
    last_selected: space.lastSelected,
    users,
    channels,
  };
  await atomicWrite(
    path.join(paths.cacheRoot, `${ui.activeTeamId}.json`),
    JSON.stringify(teamDoc),
  );
}

export async function loadDiskCache(
  paths: LaxPaths,
  store: Store,
  wantTeam = "",
): Promise<boolean> {
  try {
    const raw = await readFile(path.join(paths.cacheRoot, "teams.json"), "utf8");
    const doc = JSON.parse(raw) as FTeams;
    if (doc.version !== VERSION || !doc.teams?.length) return false;
    let active = doc.active || doc.teams[0]!.id;
    if (wantTeam && doc.teams.some((t) => t.id === wantTeam)) active = wantTeam;
    const teams: Team[] = doc.teams.map((t) => ({
      id: t.id,
      name: t.name,
      url: t.url,
    }));
    store.apply({
      update: { kind: "teams", list: teams, active },
      teamId: active,
    });
    return await loadTeamCache(paths, store, active);
  } catch {
    return false;
  }
}

async function loadTeamCache(
  paths: LaxPaths,
  store: Store,
  teamId: string,
): Promise<boolean> {
  try {
    const raw = await readFile(path.join(paths.cacheRoot, `${teamId}.json`), "utf8");
    const doc = JSON.parse(raw) as FTeamFile;
    if (doc.version !== VERSION) return false;
    store.apply({
      update: { kind: "self", userId: doc.self_id ?? "", teamName: doc.team_name ?? "" },
      teamId,
    });
    if (doc.sidebar_mode) {
      store.apply({ update: { kind: "sidebarMode", mode: doc.sidebar_mode }, teamId });
    }
    const users: User[] = (doc.users ?? []).map((u) => ({
      id: u.id,
      name: u.name,
      isBot: !!u.is_bot,
      image: u.image ?? "",
      online: !!u.online,
      statusEmoji: u.status_emoji ?? "",
      statusText: u.status_text ?? "",
    }));
    if (users.length) store.apply({ update: { kind: "users", users }, teamId });

    const channels: Channel[] = (doc.channels ?? []).map((c) =>
      emptyChannel({
        id: c.id,
        name: c.name ?? "",
        kind: c.kind,
        userId: c.user_id,
        dormant: !!c.dormant,
        section: c.section ?? "",
        place: c.place ?? "none",
        sectionRank: c.section_rank ?? 0,
        listed: c.listed !== false,
        activity: c.activity ?? "",
        historyLoaded: false,
        latest: c.messages?.length ? c.messages[c.messages.length - 1]!.ts : "",
        messages: (c.messages ?? []).map(fromFMessage),
      }),
    );
    if (channels.length) {
      store.apply({ update: { kind: "channels", channels }, teamId });
    }
    if (doc.last_selected) store.selectChannel(doc.last_selected);
    return true;
  } catch {
    return false;
  }
}
