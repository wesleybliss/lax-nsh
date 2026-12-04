import {
  emptyChannel,
  emptyMessage,
  emptyNotify,
  parseNotifyMode,
  parseSidebarMode,
  type Channel,
  type ChannelOp,
  type FeedEntry,
  type FeedKind,
  type Message,
  type NotifyPrefs,
  type Reaction,
  type SectionPlace,
  type User,
} from "./models";
import { epochMs } from "./paths";
import { readFile } from "fs/promises";
import * as path from "path";
import process from "process";
import {
  SlackApi,
  SlackApiException,
  arr,
  asObj,
  boolVal,
  intVal,
  multipartParts,
  nextCursor,
  obj,
  str,
  type JsonMap,
} from "./slack/api";
import {
  credentialsFromManual,
  type CredentialSource,
  type Credentials,
  type WorkspaceCred,
} from "./slack/credentials";
import { parseEvent, parseFiles } from "./slack/events";
import { RealtimeSocket } from "./slack/realtime";
import type { Store } from "./store";
import type { UnreadInfo, Update } from "./updates";
import { item } from "./updates";

export type NetCommand =
  | { kind: "open"; channel: string }
  | { kind: "send"; channel: string; text: string; threadTs?: string | null }
  | {
      kind: "upload";
      channel: string;
      text: string;
      threadTs?: string | null;
      paths: string[];
    }
  | { kind: "older"; channel: string; before: string }
  | { kind: "openThread"; channel: string; ts: string }
  | { kind: "react"; channel: string; ts: string; name: string; add: boolean }
  | { kind: "edit"; channel: string; ts: string; text: string }
  | { kind: "delete"; channel: string; ts: string }
  | { kind: "save"; channel: string; ts: string }
  | { kind: "mark"; channel: string; ts: string }
  | { kind: "markUnread"; channel: string; ts: string }
  | { kind: "typing"; channel: string }
  | { kind: "loadFeed"; feedKind: FeedKind }
  | { kind: "details"; channel: string }
  | { kind: "search"; channel: string; query: string }
  | { kind: "channelOp"; channel: string; op: ChannelOp; arg?: string }
  | { kind: "switchTeam"; teamId: string }
  | { kind: "setPresence"; away: boolean }
  | { kind: "manual"; url: string; token: string; cookie: string }
  | { kind: "quit" };

type Placement = { section: string; place: SectionPlace; rank: number };

function errMsg(e: unknown, fallback = "error"): string {
  if (e instanceof SlackApiException) return e.slackError;
  if (e instanceof Error) return e.message || fallback;
  return String(e) || fallback;
}

function sleep(ms: number, cancelled: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      clearInterval(iv);
      resolve();
    };
    const t = setTimeout(finish, ms);
    const iv = setInterval(() => {
      if (cancelled()) finish();
    }, 100);
  });
}

/** Zig `src/app/net.zig`: prefetch_max / prefetch_gap_ms / stale_secs / ping 20s */
const PREFETCH_MAX = 10;
const PREFETCH_GAP_MS = 600;
const THREAD_MAX = 1000;
const PING_SECS = 20;
const UPLOAD_MAX = 256 << 20;

function staleSecsFromEnv(): number {
  try {
    const v = process.env?.LAX_STALE_SECS;
    if (!v) return 60;
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : 60;
  } catch {
    return 60;
  }
}

export class NetSession {
  private queue: NetCommand[] = [];
  private waiters: Array<() => void> = [];
  private running = false;
  private cancelled = false;
  private creds: Credentials | null = null;
  private activeTeamId: string | null = null;
  private preferredTeam: string | null = null;
  private job: Promise<void> | null = null;
  private prefetch: string[] = [];
  private prefetchLoaded = new Set<string>();
  private lastPrefetchMs = 0;
  private activeApi: SlackApi | null = null;
  private onCacheSave: (() => void) | null = null;
  private dmUserIds: string[] = [];
  private staleSecs = staleSecsFromEnv();

  constructor(
    private store: Store,
    private credentials: CredentialSource,
    private teamHint?: string | null,
    private debug = false,
  ) {}

  /** Optional hook to persist disk cache after history loads. */
  setCacheSaver(fn: (() => void) | null) {
    this.onCacheSave = fn;
  }

  /** Zig `state.json` / last_team — prefer this workspace on connect. */
  setPreferredTeam(teamId: string | null) {
    this.preferredTeam = teamId;
  }

  /** Private file download using the active workspace session. */
  async downloadFile(url: string): Promise<Uint8Array> {
    if (!this.activeApi) throw new Error("not connected");
    return this.activeApi.download(url);
  }

  start() {
    if (this.job) return;
    this.cancelled = false;
    this.running = true;
    this.job = this.run().catch((e) => {
      console.error("net: run failed", e);
    });
  }

  stop() {
    this.send({ kind: "quit" });
    this.cancelled = true;
    this.running = false;
    this.job = null;
  }

  send(cmd: NetCommand) {
    this.queue.push(cmd);
    const w = this.waiters.shift();
    w?.();
  }

  private emit(update: Update, teamId?: string | null) {
    this.store.apply(item(update, teamId ?? this.activeTeamId ?? ""));
  }

  private tryReceive(): NetCommand | null {
    return this.queue.shift() ?? null;
  }

  private receive(): Promise<NetCommand> {
    return new Promise((resolve) => {
      const cmd = this.tryReceive();
      if (cmd) {
        resolve(cmd);
        return;
      }
      this.waiters.push(() => {
        resolve(this.tryReceive() ?? { kind: "quit" });
      });
    });
  }

  private async run() {
    this.emit({ kind: "connection", connection: "connecting" });
    this.creds = await this.resolveCredentials();
    if (!this.creds) return;
    let backoff = 1;
    // REST data is loaded once per (re)bootstrap; socket retries reuse it.
    let ready: { api: SlackApi; team: WorkspaceCred } | null = null;
    while (!this.cancelled) {
      let socket: RealtimeSocket | null = null;
      try {
        if (!ready) {
          const c = this.creds!;
          const team = this.pickTeam(c);
          if (!team) break;
          this.activeTeamId = team.teamId;
          this.emit({
            kind: "teams",
            list: c.workspaces.map((w) => ({
              id: w.teamId,
              name: w.name,
              url: w.url,
            })),
            active: team.teamId,
          });
          this.emit({ kind: "connection", connection: "connecting" }, team.teamId);
          this.emit({ kind: "status", text: `Connecting to ${team.name}…` }, team.teamId);
          const api = new SlackApi(team.url, team.token, c.cookie);
          this.activeApi = api;
          this.prefetch = [];
          this.prefetchLoaded = new Set();
          await this.bootstrap(api, team);
          // Catch up on whatever happened while we weren't listening.
          await this.refreshLoaded(api, team.teamId);
          ready = { api, team };
        }
        const { api, team } = ready;
        this.emit({ kind: "connection", connection: "connecting" }, team.teamId);
        socket = new RealtimeSocket(team.teamId, team.token, this.creds!.cookie);
        this.emit({ kind: "status", text: "Opening realtime…" }, team.teamId);
        let connected = false;
        try {
          await Promise.race([
            socket.connect(),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error("websocket_timeout")), 15_000),
            ),
          ]);
          connected = true;
          backoff = 1;
          if (this.debug) console.error("net: realtime connected");
          this.emit({ kind: "connection", connection: "online" }, team.teamId);
          this.emit({ kind: "status", text: "" }, team.teamId);
          await this.sessionLoop(api, socket, team);
          // Quit, team switch or new credentials: start over.
          ready = null;
        } catch (wsErr) {
          if (wsErr instanceof SlackApiException && wsErr.isAuthError) throw wsErr;
          this.emit(
            {
              kind: "status",
              text: `Realtime: ${errMsg(wsErr, "disconnected")}`,
            },
            team.teamId,
          );
          this.emit({ kind: "connection", connection: "offline" }, team.teamId);
          await socket.close();
          socket = null;
          // Still serve queued commands over REST while waiting to retry.
          const ended = await this.idle(api, team, backoff * 1000);
          // A dropped session may have missed events: bootstrap again.
          // A failed connect keeps the REST data and retries only the socket.
          if (connected || ended) ready = null;
          backoff = Math.min(backoff * 2, 30);
          continue;
        }
      } catch (e) {
        ready = null;
        if (e instanceof SlackApiException && e.isAuthError) {
          await this.credentials.clearSession();
          const extracted = await this.credentials.extractFromDesktop();
          if (extracted.ok) {
            this.creds = extracted.credentials;
            try {
              await this.credentials.saveSession(extracted.credentials);
            } catch {
              /* ignore */
            }
            continue;
          }
          this.emit({
            kind: "needManual",
            reason: `Session expired: ${e.slackError}`,
          });
          await this.waitForManual();
          continue;
        }
        this.emit({ kind: "status", text: errMsg(e, "Disconnected") });
        this.emit({ kind: "connection", connection: "offline" });
        await sleep(backoff * 1000, () => this.cancelled);
        backoff = Math.min(backoff * 2, 30);
      } finally {
        await socket?.close();
      }
    }
  }

  private async resolveCredentials(): Promise<Credentials | null> {
    const saved = await this.credentials.loadSavedSession();
    if (this.debug) {
      console.error(
        "net: loadSavedSession",
        saved.ok
          ? `ok teams=${saved.credentials.workspaces.length} cookiePct=${/%[0-9A-Fa-f]{2}/.test(saved.credentials.cookie)} teamId=${saved.credentials.workspaces[0]?.teamId}`
          : saved.message,
      );
    }
    if (saved.ok) return saved.credentials;
    const extracted = await this.credentials.extractFromDesktop();
    if (this.debug) {
      console.error(
        "net: extractFromDesktop",
        extracted.ok
          ? `ok teams=${extracted.credentials.workspaces.length}`
          : extracted.message,
      );
    }
    if (extracted.ok) {
      try {
        await this.credentials.saveSession(extracted.credentials);
      } catch {
        /* ignore */
      }
      return extracted.credentials;
    }
    this.emit({ kind: "needManual", reason: extracted.message });
    return this.waitForManual();
  }

  private async waitForManual(): Promise<Credentials | null> {
    while (!this.cancelled) {
      const cmd = await this.receive();
      if (cmd.kind === "manual") {
        const c = credentialsFromManual(cmd.url, cmd.token, cmd.cookie);
        this.creds = c;
        try {
          await this.credentials.saveSession(c);
        } catch {
          /* ignore */
        }
        this.emit({ kind: "manualDone" });
        return c;
      }
      if (cmd.kind === "quit") return null;
    }
    return null;
  }

  private pickTeam(c: Credentials): WorkspaceCred | null {
    if (this.preferredTeam) {
      const hit = c.workspaces.find((w) => w.teamId === this.preferredTeam);
      if (hit) return hit;
    }
    if (this.teamHint) {
      const h = this.teamHint.toLowerCase();
      const hit = c.workspaces.find(
        (w) =>
          w.name.toLowerCase().includes(h) || w.url.toLowerCase().includes(h),
      );
      if (hit) return hit;
    }
    return c.workspaces[0] ?? null;
  }

  private async bootstrap(api: SlackApi, team: WorkspaceCred) {
    if (this.debug) {
      console.error(
        "net: bootstrap",
        team.name,
        team.url,
        `teamId=${team.teamId}`,
        `cookieLen=${api.cookie.length}`,
      );
    }
    this.emit({ kind: "status", text: "auth.test…" }, team.teamId);
    const auth = await api.call("auth.test");
    if (this.debug) console.error("net: auth.test ok", str(auth, "user") || "?");
    const selfId = str(auth, "user_id") || "";
    this.emit({ kind: "self", userId: selfId, teamName: team.name }, team.teamId);

    let placements: Map<string, Placement> = new Map();
    try {
      this.emit({ kind: "status", text: "Loading sidebar…" }, team.teamId);
      if (this.debug) console.error("net: fetchPlacements…");
      placements = await this.fetchPlacements(api);
      if (this.debug) console.error("net: placements", placements.size);
    } catch (e) {
      if (this.debug) console.error("net: placements failed", e);
      placements = new Map();
    }
    this.emit({ kind: "status", text: "Loading conversations…" }, team.teamId);
    if (this.debug) console.error("net: fetchConversations…");
    const { channels, dmUserIds } = await this.fetchConversations(api, placements);
    if (this.debug) console.error("net: channels", channels.length, "dms", dmUserIds.length);
    this.dmUserIds = dmUserIds;
    this.emit({ kind: "channels", channels }, team.teamId);
    this.emit({ kind: "status", text: "Loading people…" }, team.teamId);
    // Let the UI paint channels before the heavier users payload.
    await sleep(0, () => false);

    if (this.debug) console.error("net: fetchUsers…");
    const userList = await this.fetchUsers(api, dmUserIds);
    if (this.debug) console.error("net: users", userList.length);
    // Chunk user emits so a single apply doesn't stall the runtime.
    const chunk = 50;
    for (let i = 0; i < userList.length; i += chunk) {
      this.emit({ kind: "users", users: userList.slice(i, i + chunk) }, team.teamId);
      await sleep(0, () => false);
    }

    try {
      if (this.debug) console.error("net: client.counts…");
      const counts = await api.call("client.counts");
      const unreads: UnreadInfo[] = [];
      for (const key of ["channels", "mpims", "ims"] as const) {
        for (const el of arr(counts, key)) {
          const o = asObj(el);
          if (!o) continue;
          unreads.push({
            id: str(o, "id") || "",
            hasUnreads:
              String(o.has_unreads) === "true" || boolVal(o, "has_unreads") === true,
            mentions: intVal(o, "mention_count") ?? 0,
            latest: str(o, "latest") || "",
          });
        }
      }
      this.emit({ kind: "unreads", items: unreads }, team.teamId);
      this.pickPrefetch(unreads, this.store.ui.selectedChannelId);
    } catch (e) {
      if (this.debug) console.error("net: counts failed", e);
    }
    this.onCacheSave?.();

    try {
      if (this.debug) console.error("net: users.prefs.get…");
      const prefs = await api.call("users.prefs.get");
      const p = obj(prefs, "prefs");
      const mode = parseSidebarMode(str(p, "sidebar_behavior"));
      this.emit({ kind: "sidebarMode", mode }, team.teamId);
      this.emitNotify(p, team.teamId);
    } catch (e) {
      if (this.debug) console.error("net: prefs failed", e);
    }
    if (this.debug) console.error("net: bootstrap done");
  }

  private emitNotify(prefs: JsonMap | null, teamId: string) {
    if (!prefs) return;
    const raw = str(prefs, "all_notifications_prefs");
    if (!raw) return;
    const mutedIds = str(prefs, "muted_channels") || "";
    try {
      this.emit(
        { kind: "notify", prefs: this.parseNotifyPrefs(raw, mutedIds) },
        teamId,
      );
    } catch {
      /* ignore */
    }
  }

  private parseNotifyPrefs(raw: string, mutedIds: string): NotifyPrefs {
    const root = JSON.parse(raw) as JsonMap;
    const global = obj(root, "global");
    const desktop = parseNotifyMode(str(global, "global_desktop"));
    const group = parseNotifyMode(str(global, "global_mpdm_desktop"));
    const keywords = str(global, "global_keywords") || "";
    const hideText = boolVal(global, "no_text_in_notifications") === true;
    const channels: NotifyPrefs["channels"] = {};
    const rawChannels = obj(root, "channels");
    if (rawChannels) {
      for (const [key, value] of Object.entries(rawChannels)) {
        const o = asObj(value);
        if (!o) continue;
        const d = str(o, "desktop");
        channels[key] = {
          desktop: d == null ? null : parseNotifyMode(d),
          muted: boolVal(o, "muted") === true,
          mutedUntil: intVal(o, "temp_mute_expiration_ts") ?? 0,
          quietBroadcast: boolVal(o, "suppress_at_channel") === true,
        };
      }
    }
    for (const id of mutedIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      if (!channels[id]) channels[id] = { muted: true, mutedUntil: 0, quietBroadcast: false };
    }
    return { desktop, group, keywords, hideText, channels };
  }

  private async fetchConversations(
    api: SlackApi,
    placements: Map<string, Placement>,
  ): Promise<{ channels: Channel[]; dmUserIds: string[] }> {
    const out: Channel[] = [];
    const dmUsers: string[] = [];
    let cursor: string | null = null;
    while (true) {
      const params: Record<string, string> = {
        types: "public_channel,private_channel,mpim,im",
        exclude_archived: "true",
        limit: "200",
      };
      if (cursor) params.cursor = cursor;
      const res = await api.call("users.conversations", params);
      for (const el of arr(res, "channels")) {
        const o = asObj(el);
        if (!o) continue;
        const ch = this.parseChannel(o, placements);
        out.push(ch);
        if (ch.kind === "im" && ch.userId) dmUsers.push(ch.userId);
      }
      cursor = nextCursor(res);
      if (!cursor) break;
    }
    return { channels: out, dmUserIds: [...new Set(dmUsers)] };
  }

  private async fetchUsers(api: SlackApi, dmUserIds: string[]): Promise<User[]> {
    const out: User[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    while (true) {
      const params: Record<string, string> = { limit: "500" };
      if (cursor) params.cursor = cursor;
      const res = await api.call("users.list", params);
      for (const el of arr(res, "members")) {
        const o = asObj(el);
        if (!o) continue;
        if (boolVal(o, "deleted") === true) continue;
        const user = this.parseUser(o);
        if (!user) continue;
        out.push(user);
        seen.add(user.id);
      }
      cursor = nextCursor(res);
      if (!cursor) break;
    }
    let asked = 0;
    for (const id of dmUserIds) {
      if (seen.has(id) || asked >= 40) continue;
      asked++;
      try {
        const res = await api.call("users.info", { user: id });
        const u = obj(res, "user");
        const user = u ? this.parseUser(u) : null;
        if (!user) continue;
        out.push(user);
        seen.add(user.id);
      } catch {
        /* skip */
      }
    }
    return out;
  }

  private parseUser(o: JsonMap): User | null {
    const id = str(o, "id");
    if (!id) return null;
    const profile = obj(o, "profile");
    const display = str(profile, "display_name") || "";
    const real = str(profile, "real_name") || "";
    return {
      id,
      name: display || real || str(o, "name") || id,
      isBot:
        boolVal(o, "is_bot") === true ||
        boolVal(o, "is_app_user") === true ||
        id === "USLACKBOT",
      image: str(profile, "image_72") || str(profile, "image_48") || "",
      online: false,
      statusEmoji: str(profile, "status_emoji") || "",
      statusText: str(profile, "status_text") || "",
    };
  }

  private async fetchPlacements(api: SlackApi): Promise<Map<string, Placement>> {
    const map = new Map<string, Placement>();
    try {
      const res = await api.call("users.channelSections.list");
      const sections = arr(res, "channel_sections")
        .map(asObj)
        .filter((x): x is JsonMap => x != null);
      const ordered = this.sectionOrder(sections);
      let rank = 0;
      let afterDms = false;
      for (const o of ordered) {
        const kind = str(o, "type") || "";
        if (kind === "direct_messages") afterDms = true;
        let place: SectionPlace;
        if (kind === "stars") place = "starred";
        else if (kind === "standard") place = afterDms ? "below" : "above";
        else continue;
        const name = str(o, "name") || "";
        const ids = arr(obj(o, "channel_ids_page"), "channel_ids");
        for (const idEl of ids) {
          if (idEl == null || typeof idEl === "object") continue;
          map.set(String(idEl), { section: name, place, rank });
        }
        if (place !== "starred") rank++;
      }
    } catch {
      /* optional */
    }
    try {
      for (let page = 1; page <= 5; page++) {
        const res = await api.call("stars.list", { page: String(page), count: "100" });
        for (const el of arr(res, "items")) {
          const o = asObj(el);
          if (!o) continue;
          const kind = str(o, "type") || "";
          if (!["channel", "group", "im"].includes(kind)) continue;
          const id = str(o, "channel");
          if (!id) continue;
          map.set(id, { section: "", place: "starred", rank: 0 });
        }
        const pages = intVal(obj(res, "paging"), "pages") ?? 1;
        if (page >= pages) break;
      }
    } catch {
      /* optional */
    }
    return map;
  }

  private sectionOrder(sections: JsonMap[]): JsonMap[] {
    const byId = new Map<string, JsonMap>();
    for (const o of sections) {
      const id = str(o, "channel_section_id");
      if (id) byId.set(id, o);
    }
    const pointedAt = new Set<string>();
    for (const o of sections) {
      const n = str(o, "next_channel_section_id");
      if (n) pointedAt.add(n);
    }
    const visited = new Set<string>();
    const out: JsonMap[] = [];
    for (const head of sections) {
      const hid = str(head, "channel_section_id");
      if (!hid || pointedAt.has(hid) || visited.has(hid)) continue;
      let cur: JsonMap | undefined = head;
      while (cur) {
        const id = str(cur, "channel_section_id");
        if (!id || visited.has(id)) break;
        visited.add(id);
        out.push(cur);
        const next = str(cur, "next_channel_section_id");
        if (!next) break;
        cur = byId.get(next);
      }
    }
    for (const sv of sections) {
      const id = str(sv, "channel_section_id");
      if (id && !visited.has(id)) out.push(sv);
    }
    return out;
  }

  private parseChannel(o: JsonMap, placements: Map<string, Placement>): Channel {
    const isIm = boolVal(o, "is_im") === true;
    const isMpim = boolVal(o, "is_mpim") === true;
    const isPrivate = boolVal(o, "is_private") === true && !isIm && !isMpim;
    const kind = isIm ? "im" : isMpim ? "mpim" : isPrivate ? "private" : "channel";
    const id = str(o, "id") || "";
    const rawName = str(o, "name") || str(o, "name_normalized") || "";
    let name = "";
    if (kind === "mpim") name = this.prettyMpim(rawName);
    else if (kind === "channel" || kind === "private") name = rawName;
    const placement = placements.get(id);
    return emptyChannel({
      id,
      name,
      kind,
      userId: str(o, "user"),
      dormant: boolVal(obj(o, "properties"), "is_dormant") === true,
      section: placement?.section ?? "",
      place: placement?.place ?? "none",
      sectionRank: placement?.rank ?? 0,
    });
  }

  private prettyMpim(name: string): string {
    let s = name;
    if (s.startsWith("mpdm-")) s = s.slice(5);
    const lastDash = s.lastIndexOf("-");
    if (lastDash >= 0 && /^\d*$/.test(s.slice(lastDash + 1))) s = s.slice(0, lastDash);
    return s.replaceAll("--", ", ");
  }

  private pickPrefetch(list: UnreadInfo[], activeId: string | null) {
    this.prefetch = [];
    const unread = list
      .filter((u) => u.hasUnreads && u.id && u.id !== activeId)
      .sort((a, b) => (a.latest < b.latest ? 1 : -1));
    const recentDms = list
      .filter(
        (u) =>
          !u.hasUnreads &&
          u.id &&
          u.id !== activeId &&
          u.id.startsWith("D") &&
          u.latest,
      )
      .sort((a, b) => (a.latest < b.latest ? 1 : -1));
    for (const u of unread) {
      if (this.prefetch.length >= PREFETCH_MAX) break;
      this.prefetch.push(u.id);
    }
    for (const u of recentDms) {
      if (this.prefetch.length >= PREFETCH_MAX) break;
      this.prefetch.push(u.id);
    }
  }

  private async prefetchOne(api: SlackApi, channel: string, teamId: string) {
    if (this.prefetchLoaded.has(channel)) return;
    this.prefetchLoaded.add(channel);
    try {
      const history = await api.call("conversations.history", {
        channel,
        limit: "25",
      });
      const messages = this.parseMessages(arr(history, "messages")).reverse();
      this.emit(
        {
          kind: "history",
          channel,
          messages,
          hasMore: boolVal(history, "has_more") === true,
          older: false,
        },
        teamId,
      );
      this.onCacheSave?.();
    } catch {
      /* soft */
    }
  }

  /**
   * Zig `subscribePresence`: presence_sub then presence_query for DM peers
   * (socket opened with no_query_on_subscribe).
   */
  private async subscribePresence(socket: RealtimeSocket) {
    const ids = this.dmUserIds;
    for (let from = 0; from < ids.length; from += 100) {
      const chunk = ids.slice(from, from + 100);
      for (const kind of ["presence_sub", "presence_query"] as const) {
        try {
          await socket.send(JSON.stringify({ type: kind, ids: chunk }));
        } catch {
          return;
        }
      }
    }
  }

  /**
   * Runs one queued command. A failing command toasts and the loop goes on;
   * only auth errors propagate (to the re-auth path). True when the session
   * should end (quit, team switch, new credentials).
   */
  private async runCommand(
    api: SlackApi,
    cmd: NetCommand,
    team: WorkspaceCred,
    socket: RealtimeSocket | null,
  ): Promise<boolean> {
    try {
      switch (cmd.kind) {
        case "quit":
          await socket?.close();
          return true;
        case "switchTeam":
          this.preferredTeam = cmd.teamId;
          await socket?.close();
          return true;
        case "manual":
          this.creds = credentialsFromManual(cmd.url, cmd.token, cmd.cookie);
          try {
            await this.credentials.saveSession(this.creds);
          } catch {
            /* ignore */
          }
          this.emit({ kind: "manualDone" });
          await socket?.close();
          return true;
        case "open":
          await this.openChannel(api, cmd.channel, team.teamId);
          break;
        case "send":
          await this.sendMessage(api, cmd);
          break;
        case "upload":
          await this.uploadFiles(api, cmd);
          break;
        case "older":
          await this.loadOlder(api, cmd, team.teamId);
          break;
        case "openThread":
          await this.openThread(api, cmd, team.teamId);
          break;
        case "react":
          await this.react(api, cmd);
          break;
        case "edit":
          await this.edit(api, cmd);
          break;
        case "delete":
          await this.deleteMsg(api, cmd);
          break;
        case "save":
          await this.save(api, cmd);
          break;
        case "mark":
          await this.mark(api, cmd);
          break;
        case "markUnread":
          await this.markUnread(api, cmd);
          break;
        case "loadFeed":
          await this.loadFeed(api, cmd.feedKind, team.teamId);
          break;
        case "details":
          await this.fetchDetails(api, cmd.channel, team.teamId);
          break;
        case "search":
          await this.searchMessages(api, cmd.channel, cmd.query, team.teamId);
          break;
        case "channelOp":
          await this.runChannelOp(api, cmd, team.teamId);
          break;
        case "setPresence":
          try {
            await api.call("users.setPresence", {
              presence: cmd.away ? "away" : "auto",
            });
          } catch {
            /* ignore */
          }
          break;
        case "typing":
          try {
            await socket?.send(`{"type":"typing","channel":"${cmd.channel}"}`);
          } catch {
            /* ignore */
          }
          break;
      }
      return false;
    } catch (e) {
      if (e instanceof SlackApiException && e.isAuthError) throw e;
      this.emit(
        { kind: "toast", text: `Couldn't ${cmd.kind}: ${errMsg(e)}` },
        team.teamId,
      );
      return false;
    }
  }

  /** Waits out a reconnect backoff without starving queued commands. */
  private async idle(api: SlackApi, team: WorkspaceCred, ms: number): Promise<boolean> {
    const until = epochMs() + ms;
    while (!this.cancelled && epochMs() < until) {
      const cmd = this.tryReceive();
      if (cmd) {
        if (await this.runCommand(api, cmd, team, null)) return true;
        continue;
      }
      await sleep(Math.min(250, until - epochMs()), () => this.cancelled);
    }
    return false;
  }

  /** Refetches the latest page of the open channel, then queues other loaded ones. */
  private async refreshLoaded(api: SlackApi, teamId: string) {
    const selected = this.store.ui.selectedChannelId;
    if (selected) {
      this.prefetchLoaded.add(selected);
      try {
        await this.refreshChannel(api, selected, teamId);
      } catch (e) {
        if (e instanceof SlackApiException && e.isAuthError) throw e;
        if (this.debug) console.error("net: refresh selected failed", e);
      }
    }
    const loaded = (this.store.ui.spaces[teamId]?.channels ?? [])
      .filter((c) => c.id !== selected && c.messages.length > 0)
      .sort((a, b) => (a.latest < b.latest ? 1 : -1))
      .map((c) => c.id);
    for (const id of loaded) {
      if (this.prefetch.length >= PREFETCH_MAX) break;
      if (!this.prefetch.includes(id)) this.prefetch.push(id);
    }
  }

  private async sessionLoop(api: SlackApi, socket: RealtimeSocket, team: WorkspaceCred) {
    await this.subscribePresence(socket);
    let lastTraffic = epochMs();
    let lastPing = 0;
    const staleMs = this.staleSecs * 1000;
    while (!this.cancelled) {
      // Time spent in commands isn't time the socket was silent: we weren't reading.
      const busyFrom = epochMs();
      while (true) {
        const cmd = this.tryReceive();
        if (!cmd) break;
        if (await this.runCommand(api, cmd, team, socket)) return;
      }
      lastTraffic += epochMs() - busyFrom;

      const now = epochMs();
      if (now - lastPing > PING_SECS * 1000) {
        await socket.ping();
        lastPing = now;
      }
      if (socket.hasPending) lastTraffic = now;
      if (now - lastTraffic > staleMs) {
        this.emit({ kind: "status", text: "Connection stale; reconnecting" }, team.teamId);
        await socket.close();
        throw new Error("stale socket");
      }

      if (
        this.prefetch.length > 0 &&
        this.queue.length === 0 &&
        now - this.lastPrefetchMs >= PREFETCH_GAP_MS
      ) {
        const id = this.prefetch.shift();
        if (id) {
          this.lastPrefetchMs = now;
          await this.prefetchOne(api, id, team.teamId);
          lastTraffic += epochMs() - now;
        }
      }

      const frame = await socket.next(500);
      if (frame == null) {
        if (socket.isClosed) throw new Error("socket closed");
        continue;
      }
      lastTraffic = epochMs();
      const ev = parseEvent(frame);
      switch (ev.kind) {
        case "hello":
        case "pong":
        case "reconnectUrl":
        case "unknown":
          break;
        case "userInvalidated":
          // Profile changed (status, name, picture): fetch it again
          void this.refreshUser(api, ev.user, team.teamId);
          break;
        case "message":
          this.emit({ kind: "message", channel: ev.channel, message: ev.message }, team.teamId);
          break;
        case "changed":
          this.emit(
            {
              kind: "edited",
              channel: ev.channel,
              ts: ev.ts,
              text: ev.text,
              files: ev.files,
              replyCount: ev.replyCount,
              latestReply: ev.latestReply,
            },
            team.teamId,
          );
          break;
        case "deleted":
          this.emit(
            { kind: "deleted", channel: ev.channel, ts: ev.ts, threadTs: ev.threadTs },
            team.teamId,
          );
          break;
        case "replyCount":
          this.emit(
            {
              kind: "replyCount",
              channel: ev.channel,
              ts: ev.ts,
              count: ev.count,
              latestReply: ev.latestReply,
            },
            team.teamId,
          );
          break;
        case "typing":
          this.emit(
            { kind: "typing", channel: ev.channel, user: ev.user, atMs: epochMs() },
            team.teamId,
          );
          break;
        case "marked":
          this.emit(
            {
              kind: "marked",
              channel: ev.channel,
              ts: ev.ts,
              unread: ev.unread,
              mentions: ev.mentions,
            },
            team.teamId,
          );
          break;
        case "reaction":
          this.emit(
            {
              kind: "reaction",
              channel: ev.channel,
              ts: ev.ts,
              name: ev.name,
              user: ev.user,
              added: ev.added,
            },
            team.teamId,
          );
          break;
        case "presence":
          this.emit(
            { kind: "presence", users: ev.users, active: ev.state === "active" },
            team.teamId,
          );
          break;
      }
    }
  }

  private parseMessages(list: unknown[]): Message[] {
    const out: Message[] = [];
    for (const el of list) {
      const o = asObj(el);
      if (!o) continue;
      out.push(this.parseMessage(o));
    }
    return out;
  }

  private parseMessage(o: JsonMap): Message {
    const selfId =
      (this.activeTeamId && this.store.ui.spaces[this.activeTeamId]?.selfId) || "";
    const reactions: Reaction[] = [];
    for (const el of arr(o, "reactions")) {
      const r = asObj(el);
      if (!r) continue;
      const users = arr(r, "users")
        .map((u) => (typeof u === "string" ? u : ""))
        .filter(Boolean);
      const mine = !!selfId && users.includes(selfId);
      reactions.push({
        name: str(r, "name") || "",
        count: intVal(r, "count") ?? users.length,
        mine,
        users,
      });
    }
    return emptyMessage({
      ts: str(o, "ts") || "",
      user: str(o, "user") || str(o, "bot_id"),
      botName: str(o, "username") || str(obj(o, "bot_profile"), "name"),
      text: str(o, "text") || "",
      threadTs: str(o, "thread_ts"),
      subtype: str(o, "subtype"),
      replyCount: intVal(o, "reply_count") ?? 0,
      latestReply: str(o, "latest_reply") || "",
      files: parseFiles(o),
      reactions,
      hidden: boolVal(o, "hidden") === true,
    });
  }

  private async openChannel(api: SlackApi, channel: string, teamId: string) {
    this.store.selectChannel(channel);
    await this.refreshChannel(api, channel, teamId);
  }

  /** Replaces a channel's messages with its latest page (no selection change). */
  private async refreshChannel(api: SlackApi, channel: string, teamId: string) {
    const history = await api.call("conversations.history", {
      channel,
      limit: "40",
    });
    const messages = this.parseMessages(arr(history, "messages")).reverse();
    this.emit(
      {
        kind: "history",
        channel,
        messages,
        hasMore: boolVal(history, "has_more") === true,
        older: false,
      },
      teamId,
    );
    if (messages.length > 0) {
      await this.mark(api, { kind: "mark", channel, ts: messages[messages.length - 1]!.ts });
    }
    this.onCacheSave?.();
  }

  private async loadOlder(
    api: SlackApi,
    cmd: Extract<NetCommand, { kind: "older" }>,
    teamId: string,
  ) {
    const history = await api.call("conversations.history", {
      channel: cmd.channel,
      latest: cmd.before,
      limit: "40",
      inclusive: "false",
    });
    const messages = this.parseMessages(arr(history, "messages")).reverse();
    this.emit(
      {
        kind: "history",
        channel: cmd.channel,
        messages,
        hasMore: boolVal(history, "has_more") === true,
        older: true,
      },
      teamId,
    );
  }

  private async openThread(
    api: SlackApi,
    cmd: Extract<NetCommand, { kind: "openThread" }>,
    teamId: string,
  ) {
    this.emit({ kind: "threadOpen", channel: cmd.channel, threadTs: cmd.ts }, teamId);
    const messages: Message[] = [];
    let cursor = "";
    do {
      const params: Record<string, string> = {
        channel: cmd.channel,
        ts: cmd.ts,
        limit: "200",
      };
      if (cursor) params.cursor = cursor;
      const replies = await api.call("conversations.replies", params);
      messages.push(...this.parseMessages(arr(replies, "messages")));
      cursor = str(obj(replies, "response_metadata"), "next_cursor") || "";
    } while (cursor && messages.length < THREAD_MAX);
    this.emit(
      { kind: "threadHistory", channel: cmd.channel, threadTs: cmd.ts, messages },
      teamId,
    );
  }

  /**
   * Zig `uploadFiles`: files.getUploadURL → POST bytes → files.completeUpload.
   */
  private async uploadFiles(api: SlackApi, cmd: Extract<NetCommand, { kind: "upload" }>) {
    const done: Array<{ id: string; title: string }> = [];
    for (const filePath of cmd.paths) {
      const name = path.basename(filePath);
      this.emit({ kind: "status", text: `Uploading ${name}…` });
      try {
        const id = await this.uploadOne(api, filePath, name);
        done.push({ id, title: name });
      } catch (e) {
        this.emit({
          kind: "status",
          text: `Could not upload ${name}: ${errMsg(e)}`,
        });
      }
    }
    if (done.length === 0) return;
    const params: Record<string, string> = {
      files: JSON.stringify(done),
      channel: cmd.channel,
    };
    if (cmd.text) params.intro = cmd.text;
    if (cmd.threadTs) params.thread_ts = cmd.threadTs;
    try {
      await api.call("files.completeUpload", params);
      this.emit({ kind: "status", text: "" });
    } catch (e) {
      this.emit({ kind: "status", text: `Upload failed: ${errMsg(e)}` });
    }
  }

  private async uploadOne(api: SlackApi, filePath: string, name: string): Promise<string> {
    const bytes = await readFile(filePath);
    if (bytes.length > UPLOAD_MAX) throw new Error("too large");
    const parts = multipartParts(name);
    const body = new Uint8Array(parts.head.length + bytes.length + parts.tail.length);
    body.set(parts.head, 0);
    body.set(bytes, parts.head.length);
    body.set(parts.tail, parts.head.length + bytes.length);
    const res = await api.call("files.getUploadURL", {
      filename: name,
      length: String(bytes.length),
    });
    const id = str(res, "file");
    const url = str(res, "upload_url");
    if (!id || !url) throw new Error("NoUploadUrl");
    await api.upload(url, body, parts.contentType);
    return id;
  }

  private async sendMessage(api: SlackApi, cmd: Extract<NetCommand, { kind: "send" }>) {
    const params: Record<string, string> = {
      channel: cmd.channel,
      text: cmd.text,
      as_user: "true",
    };
    if (cmd.threadTs) params.thread_ts = cmd.threadTs;
    const res = await api.call("chat.postMessage", params);
    const m = obj(res, "message");
    if (!m) return;
    this.emit(
      { kind: "message", channel: cmd.channel, message: this.parseMessage(m) },
      this.activeTeamId ?? "",
    );
  }

  private async react(api: SlackApi, cmd: Extract<NetCommand, { kind: "react" }>) {
    try {
      await api.call(cmd.add ? "reactions.add" : "reactions.remove", {
        channel: cmd.channel,
        timestamp: cmd.ts,
        name: cmd.name,
      });
    } catch {
      /* ignore */
    }
  }

  private async edit(api: SlackApi, cmd: Extract<NetCommand, { kind: "edit" }>) {
    try {
      await api.call("chat.update", {
        channel: cmd.channel,
        ts: cmd.ts,
        text: cmd.text,
      });
      this.emit(
        { kind: "edited", channel: cmd.channel, ts: cmd.ts, text: cmd.text, files: [] },
        this.activeTeamId ?? "",
      );
    } catch {
      this.emit({ kind: "toast", text: "Couldn't edit message" });
    }
  }

  private async deleteMsg(api: SlackApi, cmd: Extract<NetCommand, { kind: "delete" }>) {
    try {
      await api.call("chat.delete", { channel: cmd.channel, ts: cmd.ts });
      this.emit(
        { kind: "deleted", channel: cmd.channel, ts: cmd.ts },
        this.activeTeamId ?? "",
      );
    } catch {
      this.emit({ kind: "toast", text: "Couldn't delete message" });
    }
  }

  private async save(api: SlackApi, cmd: Extract<NetCommand, { kind: "save" }>) {
    try {
      await api.call("saved.add", {
        item_type: "message",
        item_id: cmd.channel,
        ts: cmd.ts,
      });
      this.emit({ kind: "toast", text: "Added to saved" });
    } catch {
      this.emit({ kind: "toast", text: "Couldn't save message" });
    }
  }

  private async mark(api: SlackApi, cmd: Extract<NetCommand, { kind: "mark" }>) {
    try {
      await api.call("conversations.mark", { channel: cmd.channel, ts: cmd.ts });
      this.emit(
        { kind: "marked", channel: cmd.channel, ts: cmd.ts, unread: 0, mentions: 0 },
        this.activeTeamId ?? "",
      );
    } catch (e) {
      if (this.debug) console.error("net: conversations.mark failed", cmd.channel, e);
    }
  }

  private async markUnread(api: SlackApi, cmd: Extract<NetCommand, { kind: "markUnread" }>) {
    const before = this.tsBefore(cmd.ts);
    if (!before) return;
    try {
      await api.call("conversations.mark", { channel: cmd.channel, ts: before });
      this.emit(
        { kind: "marked", channel: cmd.channel, ts: before, unread: 1, mentions: 0 },
        this.activeTeamId ?? "",
      );
    } catch {
      /* ignore */
    }
  }

  private tsBefore(ts: string): string | null {
    const dot = ts.indexOf(".");
    const secsPart = dot < 0 ? ts : ts.slice(0, dot);
    const secs = parseInt(secsPart, 10);
    if (!Number.isFinite(secs)) return null;
    const frac = dot < 0 ? "000000" : ts.slice(dot + 1);
    return secs <= 0 ? null : `${secs - 1}.${frac}`;
  }

  private async runChannelOp(
    api: SlackApi,
    cmd: Extract<NetCommand, { kind: "channelOp" }>,
    teamId: string,
  ) {
    const callOk = async (method: string, params: Record<string, string>, what: string) => {
      try {
        await api.call(method, params);
        return true;
      } catch (e) {
        this.emit({ kind: "toast", text: `${what} failed: ${errMsg(e)}` });
        return false;
      }
    };
    switch (cmd.op) {
      case "star":
      case "unstar": {
        const ok = await callOk(
          cmd.op === "star" ? "stars.add" : "stars.remove",
          { channel: cmd.channel },
          "Star",
        );
        if (ok) await this.refreshConversations(api, teamId);
        break;
      }
      case "newSection": {
        if (!(cmd.arg ?? "").trim()) return;
        const ok = await callOk(
          "users.channelSections.create",
          { name: cmd.arg!, channels: cmd.channel },
          "New section",
        );
        if (ok) await this.refreshConversations(api, teamId);
        break;
      }
      case "close":
        if (await callOk("conversations.close", { channel: cmd.channel }, "Close")) {
          this.emit({ kind: "left", channel: cmd.channel }, teamId);
        }
        break;
      case "leave":
        if (await callOk("conversations.leave", { channel: cmd.channel }, "Leave")) {
          this.emit({ kind: "left", channel: cmd.channel }, teamId);
        }
        break;
      case "notifyAll":
      case "notifyMentions":
      case "mute":
      case "unmute":
        await this.setChannelNotify(api, cmd.channel, cmd.op, teamId);
        break;
    }
  }

  private async refreshConversations(api: SlackApi, teamId: string) {
    try {
      const placements = await this.fetchPlacements(api);
      const { channels } = await this.fetchConversations(api, placements);
      this.emit({ kind: "channels", channels }, teamId);
    } catch {
      this.emit({ kind: "toast", text: "Couldn't refresh conversations" });
    }
  }

  private async setChannelNotify(
    api: SlackApi,
    channel: string,
    op: ChannelOp,
    teamId: string,
  ) {
    try {
      const prefs = obj(await api.call("users.prefs.get"), "prefs");
      if (!prefs) return;
      const raw = str(prefs, "all_notifications_prefs") || "{}";
      const edited = this.editNotifyPrefs(raw, channel, op);
      if (!edited) {
        this.emit({
          kind: "toast",
          text: "Notification settings failed: unreadable settings",
        });
        return;
      }
      await api.call("users.prefs.set", {
        name: "all_notifications_prefs",
        value: edited,
      });
      const again = obj(await api.call("users.prefs.get"), "prefs");
      this.emitNotify(again, teamId);
    } catch {
      this.emit({ kind: "toast", text: "Couldn't update notification settings" });
    }
  }

  private editNotifyPrefs(raw: string, channel: string, op: ChannelOp): string | null {
    try {
      const root = { ...(JSON.parse(raw) as JsonMap) };
      const rootChannels = asObj(root.channels) ?? {};
      const channels = { ...rootChannels };
      const own = { ...(asObj(channels[channel]) ?? {}) };
      switch (op) {
        case "notifyAll":
          own.desktop = "everything";
          break;
        case "notifyMentions":
          own.desktop = "mentions";
          break;
        case "mute":
          own.muted = true;
          own.temp_mute_expiration_ts = 0;
          break;
        case "unmute":
          own.muted = false;
          own.temp_mute_expiration_ts = 0;
          break;
      }
      channels[channel] = own;
      root.channels = channels;
      return JSON.stringify(root);
    } catch {
      return null;
    }
  }

  private async refreshUser(api: SlackApi, id: string, teamId: string) {
    if (!id) return;
    try {
      const res = await api.call("users.info", { user: id });
      const u = obj(res, "user");
      const user = u ? this.parseUser(u) : null;
      if (user) this.emit({ kind: "users", users: [user] }, teamId);
    } catch {
      /* optional */
    }
  }

  /** What a conversation is about: topic, purpose, size, and for a DM the person. */
  private async fetchDetails(api: SlackApi, channel: string, teamId: string) {
    let info: JsonMap | null = null
    try {
      const res = await api.call("conversations.info", {
        channel,
        include_num_members: "true",
      })
      info = obj(res, "channel")
    } catch {
      /* the dialog stays on "Loading…" */
    }
    if (!info) return
    let topic = str(obj(info, "topic"), "value") || ""
    let status = ""
    let timezone = ""
    if (boolVal(info, "is_im") === true) {
      const uid = str(info, "user")
      if (uid) {
        try {
          const res = await api.call("users.info", { user: uid })
          const user = obj(res, "user")
          const profile = obj(user, "profile")
          timezone = str(user, "tz_label") || ""
          topic = str(profile, "title") || ""
          status = str(profile, "status_text") || ""
        } catch {
          /* optional */
        }
      }
    }
    this.emit(
      {
        kind: "details",
        details: {
          channel,
          topic,
          purpose: str(obj(info, "purpose"), "value") || "",
          creator: str(info, "creator") || "",
          created: intVal(info, "created") ?? 0,
          members: intVal(info, "num_members") ?? 0,
          timezone,
          status,
        },
      },
      teamId,
    )
  }

  /** Messages matching `query` (Slack's own search syntax), newest first. */
  private async searchMessages(
    api: SlackApi,
    channel: string,
    query: string,
    teamId: string,
  ) {
    const entries: FeedEntry[] = []
    try {
      const res = await api.call("search.messages", {
        query,
        count: "20",
        sort: "timestamp",
        sort_dir: "desc",
      })
      for (const el of arr(obj(res, "messages"), "matches")) {
        const o = asObj(el)
        if (!o) continue
        // Search matches carry their own channel; the dialog is scoped to one
        entries.push({
          channel: str(obj(o, "channel"), "id") || channel,
          ts: str(o, "ts") || "",
          threadTs: "",
          user: str(o, "user") || str(o, "username") || "",
          text: str(o, "text") || "",
          note: "",
          replyUser: "",
          replyText: "",
          unread: false,
        })
      }
    } catch (e) {
      this.emit({ kind: "toast", text: `Search failed: ${errMsg(e, "error")}` })
    }
    this.emit({ kind: "found", results: { channel, query, entries } }, teamId)
  }

  private async loadFeed(api: SlackApi, kind: FeedKind, teamId: string) {
    let entries: FeedEntry[] = [];
    try {
      if (kind === "threads") entries = await this.threadsFeed(api);
      else if (kind === "drafts") entries = await this.draftsFeed(api);
      else entries = await this.savedFeed(api);
    } catch {
      entries = [];
    }
    this.emit({ kind: "feed", feedKind: kind, entries }, teamId);
  }

  private async threadsFeed(api: SlackApi): Promise<FeedEntry[]> {
    const res = await api.call("subscriptions.thread.getView", { limit: "30" });
    const out: FeedEntry[] = [];
    for (const tv of arr(res, "threads")) {
      const o = asObj(tv);
      if (!o) continue;
      const root = obj(o, "root_msg");
      if (!root) continue;
      const channel = str(root, "channel");
      const ts = str(root, "ts");
      if (!channel || !ts) continue;
      const replies = arr(o, "latest_replies");
      const newest = replies.length === 0 ? null : asObj(replies[replies.length - 1]);
      const count = intVal(root, "reply_count") ?? 0;
      const lastRead = str(root, "last_read") || "";
      const latest = str(root, "latest_reply") || "";
      out.push({
        channel,
        ts,
        threadTs: str(root, "thread_ts") || ts,
        user: str(root, "user") || str(root, "bot_id") || "",
        text: str(root, "text") || "",
        note: `${count} ${count === 1 ? "reply" : "replies"}`,
        replyUser: str(newest, "user") || str(newest, "bot_id") || "",
        replyText: str(newest, "text") || "",
        unread: latest.length > 0 && lastRead < latest,
      });
    }
    return out;
  }

  private flattenRichText(nodes: unknown[]): string {
    let s = "";
    const walk = (list: unknown[]) => {
      for (const el of list) {
        const o = asObj(el);
        if (!o) continue;
        const kind = str(o, "type");
        switch (kind) {
          case "text":
            s += str(o, "text") || "";
            break;
          case "link":
            s += str(o, "url") || "";
            break;
          case "user":
            s += `<@${str(o, "user_id") || ""}>`;
            break;
          case "channel":
            s += `<#${str(o, "channel_id") || ""}>`;
            break;
          case "emoji":
            s += `:${str(o, "name") || ""}:`;
            break;
          case "broadcast":
            s += `@${str(o, "range") || "here"}`;
            break;
        }
        const e = o.elements;
        if (Array.isArray(e)) walk(e);
        if (kind === "rich_text_list" || kind === "rich_text_preformatted") s += "\n";
      }
    };
    walk(nodes);
    return s.trim();
  }

  private async draftsFeed(api: SlackApi): Promise<FeedEntry[]> {
    const res = await api.call("drafts.list");
    const drafts = arr(res, "drafts").map(asObj).filter((x): x is JsonMap => x != null);
    const out: FeedEntry[] = [];
    for (const wanted of ["Draft", "Scheduled", "Sent"] as const) {
      for (const o of drafts) {
        if (boolVal(o, "is_deleted") === true) continue;
        const scheduled = (intVal(o, "date_scheduled") ?? 0) > 0;
        let label: string;
        if (boolVal(o, "is_sent") === true) label = "Sent";
        else if (scheduled) label = "Scheduled";
        else label = "Draft";
        if (label !== wanted) continue;
        const dests = arr(o, "destinations");
        const dest = dests.length === 0 ? null : asObj(dests[0]);
        if (!dest) continue;
        const channel = str(dest, "channel_id");
        if (!channel) continue;
        const sentTs = str(dest, "message_ts") || "";
        const ts = sentTs || str(o, "last_updated_ts") || "";
        out.push({
          channel,
          ts,
          threadTs: "",
          user: str(o, "user_id") || "",
          text: this.flattenRichText(arr(o, "blocks")),
          note: label,
          replyUser: "",
          replyText: "",
          unread: false,
        });
      }
    }
    return out;
  }

  private async savedFeed(api: SlackApi): Promise<FeedEntry[]> {
    const res = await api.call("saved.list");
    const out: FeedEntry[] = [];
    for (const el of arr(res, "saved_items")) {
      if (out.length >= 15) break;
      const o = asObj(el);
      if (!o) continue;
      if (str(o, "item_type") !== "message") continue;
      if (boolVal(o, "is_archived") === true) continue;
      if ((intVal(o, "date_completed") ?? 0) > 0) continue;
      const channel = str(o, "item_id");
      const ts = str(o, "ts");
      if (!channel || !ts) continue;
      let user = "";
      let text = "";
      try {
        const hist = await api.call("conversations.history", {
          channel,
          latest: ts,
          inclusive: "true",
          limit: "1",
        });
        const msgs = arr(hist, "messages");
        const msg = msgs.length === 0 ? null : asObj(msgs[0]);
        if (msg && str(msg, "ts") === ts) {
          user = str(msg, "user") || str(msg, "bot_id") || "";
          text = str(msg, "text") || "";
        }
      } catch {
        /* skip body */
      }
      out.push({
        channel,
        ts,
        threadTs: "",
        user,
        text,
        note: "",
        replyUser: "",
        replyText: "",
        unread: false,
      });
    }
    return out;
  }
}

// silence unused import warning if any
void emptyNotify;
