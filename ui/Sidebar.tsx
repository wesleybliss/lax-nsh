import { Scroll, signal, Text, View } from "nsh";
import {
  Avatar,
  ContextMenu,
  Dialog,
  Input,
  MenuItem,
  MenuSeparator,
} from "nsh/base";
import {
  displayName,
  isMuted,
  notifyModeFor,
  shownInSidebar,
  TOP_NAV,
  topViewLabel,
  topViewNeedsAttention,
  type Channel,
  type ChannelOp,
  type FeedKind,
  type FeedPage,
  type NotifyPrefs,
  type SidebarMode,
  type TopView,
  type User,
} from "../models";
import { epochMs } from "../paths";
import { emojiForReaction } from "../slack/emoji";
import type { ThemeColors } from "./theme";

export type ChannelActions = {
  notify: () => NotifyPrefs;
  onCopyName: (ch: Channel) => void;
  onCopyLink: (ch: Channel) => void;
  onOp: (channelId: string, op: ChannelOp, arg?: string) => void;
  /** "View conversation details" / "Search in conversation". */
  onInspect: (ch: Channel, what: "details" | "search") => void;
};

function named(ch: Channel, users: Record<string, User>): boolean {
  if (ch.kind === "im") return users[ch.userId ?? ""] != null;
  return ch.name.length > 0;
}

function activityKey(c: Channel): string {
  return c.activity || c.latest;
}

function sorted(items: Channel[], compare: (a: Channel, b: Channel) => number): Channel[] {
  return [...items].sort(compare);
}

type Row =
  | { kind: "nav"; view: TopView; attention: boolean }
  | { kind: "section"; label: string; key: string }
  | { kind: "channel"; channel: Channel; sectionKey: string }
  | { kind: "hidden"; label: string; sectionKey: string; hidden: number; showHidden: boolean }
  | { kind: "empty" };

export function Sidebar(props: {
  teamName: () => string;
  channels: () => Channel[];
  users: () => Record<string, User>;
  selfId: () => string;
  selectedId: () => string | null;
  topView: () => TopView;
  feeds: () => Partial<Record<FeedKind, FeedPage>>;
  sidebarMode: () => SidebarMode;
  rowHeight: () => number;
  colors: () => ThemeColors;
  onSelect: (id: string) => void;
  onTopView: (v: TopView) => void;
  actions: ChannelActions;
}) {
  const filter = signal("");
  const showHiddenDms = signal(false);
  const showHiddenChans = signal(false);
  const showHiddenApps = signal(false);
  const sectionDialog = signal<{ channelId: string } | null>(null);
  const sectionName = signal("");
  const leaveDialog = signal<Channel | null>(null);
  const colors = props.colors;

  const rows = (): Row[] => {
    const users = props.users();
    const selfId = props.selfId();
    const feeds = props.feeds();
    const filtering = filter().trim().length > 0;
    const q = filter().toLowerCase();
    const all = props.channels().filter((c) => named(c, users));
    const matches = (ch: Channel) =>
      !filtering || displayName(ch, users, selfId).toLowerCase().includes(q);

    const byRankThenName = (a: Channel, b: Channel) => {
      const r = a.sectionRank - b.sectionRank;
      if (r !== 0) return r;
      return displayName(a, users, selfId)
        .toLowerCase()
        .localeCompare(displayName(b, users, selfId).toLowerCase());
    };
    const starredCmp = (a: Channel, b: Channel) => {
      const aSelf = a.kind === "im" && a.userId === selfId;
      const bSelf = b.kind === "im" && b.userId === selfId;
      if (aSelf && !bSelf) return -1;
      if (!aSelf && bSelf) return 1;
      return displayName(a, users, selfId)
        .toLowerCase()
        .localeCompare(displayName(b, users, selfId).toLowerCase());
    };

    const starred = sorted(
      all.filter((c) => c.place === "starred" && matches(c)),
      starredCmp,
    );
    const above = sorted(
      all.filter((c) => c.place === "above" && matches(c)),
      byRankThenName,
    );
    const below = sorted(
      all.filter((c) => c.place === "below" && matches(c)),
      byRankThenName,
    );
    const unplaced = all.filter((c) => c.place === "none" && matches(c));
    const dms = unplaced.filter((c) => c.kind === "im" || c.kind === "mpim");
    const people = sorted(
      dms.filter((c) => users[c.userId ?? ""]?.isBot !== true),
      (a, b) => activityKey(b).localeCompare(activityKey(a)),
    );
    const apps = sorted(
      dms.filter((c) => users[c.userId ?? ""]?.isBot === true),
      (a, b) => activityKey(b).localeCompare(activityKey(a)),
    );
    const channelsList = sorted(
      unplaced.filter((c) => c.kind === "channel" || c.kind === "private"),
      (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    );

    const out: Row[] = [];
    if (!filtering) {
      for (const view of TOP_NAV) {
        out.push({
          kind: "nav",
          view,
          attention: topViewNeedsAttention(view, feeds),
        });
      }
    }

    const pushSection = (
      label: string,
      list: Channel[],
      showHidden: boolean,
      setShow: (v: boolean) => void,
      always: boolean,
      toggleable = true,
    ) => {
      const shown: Channel[] = [];
      let hidden = 0;
      const mode = props.sidebarMode();
      const selected = props.selectedId();
      for (const ch of list) {
        if (filtering || ch.id === selected || showHidden || shownInSidebar(ch, mode)) {
          shown.push(ch);
        } else hidden++;
      }
      if (!always && shown.length === 0 && !(hidden > 0 || showHidden)) return;
      if (!always && shown.length === 0 && filtering) return;
      const key = label;
      out.push({ kind: "section", label, key });
      for (const ch of shown) out.push({ kind: "channel", channel: ch, sectionKey: key });
      if (toggleable && !filtering && (hidden > 0 || showHidden)) {
        out.push({ kind: "hidden", label, sectionKey: key, hidden, showHidden });
      }
      void setShow;
    };

    pushSection("Starred", starred, true, () => undefined, false, false);

    // custom above sections
    {
      const groups = new Map<string, Channel[]>();
      for (const ch of above) {
        const name = ch.section || "Section";
        const k = `${ch.sectionRank}\0${name}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(ch);
      }
      for (const group of groups.values()) {
        const first = group[0]!;
        const label = first.section || "Section";
        const mode = props.sidebarMode();
        const shown = group.filter(
          (ch) =>
            filtering || ch.id === props.selectedId() || shownInSidebar(ch, mode),
        );
        if (shown.length === 0) continue;
        const key = `custom-${label}-${first.sectionRank}`;
        out.push({ kind: "section", label, key });
        for (const ch of shown) out.push({ kind: "channel", channel: ch, sectionKey: key });
      }
    }

    pushSection(
      "Direct messages",
      people,
      showHiddenDms(),
      (v) => showHiddenDms.set(v),
      !filtering,
    );
    pushSection(
      "Channels",
      channelsList,
      showHiddenChans(),
      (v) => showHiddenChans.set(v),
      !filtering,
    );

    {
      const groups = new Map<string, Channel[]>();
      for (const ch of below) {
        const name = ch.section || "Section";
        const k = `${ch.sectionRank}\0${name}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(ch);
      }
      for (const group of groups.values()) {
        const first = group[0]!;
        const label = first.section || "Section";
        const mode = props.sidebarMode();
        const shown = group.filter(
          (ch) =>
            filtering || ch.id === props.selectedId() || shownInSidebar(ch, mode),
        );
        if (shown.length === 0) continue;
        const key = `custom-below-${label}-${first.sectionRank}`;
        out.push({ kind: "section", label, key });
        for (const ch of shown) out.push({ kind: "channel", channel: ch, sectionKey: key });
      }
    }

    pushSection("Apps", apps, showHiddenApps(), (v) => showHiddenApps.set(v), false);

    if (
      filtering &&
      !out.some((r) => r.kind === "channel")
    ) {
      out.push({ kind: "empty" });
    }
    return out;
  };

  const toggleHidden = (label: string) => {
    if (label === "Direct messages") showHiddenDms.set(!showHiddenDms());
    else if (label === "Channels") showHiddenChans.set(!showHiddenChans());
    else if (label === "Apps") showHiddenApps.set(!showHiddenApps());
  };

  // Each calls this once per row key (a key's kind never changes). Everything
  // that changes is read inside JSX, so a row updates in place: rebuilding it
  // would reload avatars on every presence event.
  const renderRow = (row: () => Row) => {
    const kind = row().kind;
    if (kind === "nav") {
      const r = () => row() as Extract<Row, { kind: "nav" }>;
      const selected = () => props.topView() === r().view;
      const attention = () => r().attention;
      return (
        <View
          role="button"
          onPress={() => props.onTopView(r().view)}
          testID={`top-${r().view}`}
          class="mx-0 flex-row items-center rounded-lg px-3"
          style={{
            height: props.rowHeight(),
            backgroundColor: selected() ? colors().hover : undefined,
          }}
        >
          <Text
            class={`text-[14px] leading-5 ${attention() ? "font-bold" : selected() ? "font-semibold" : ""}`}
            style={{
              color: selected() || attention() ? colors().text : colors().muted,
              fontWeight: attention() ? "700" : selected() ? "600" : "400",
              numberOfLines: 1,
            }}
          >
            {topViewLabel(r().view)}
          </Text>
        </View>
      );
    }
    if (kind === "section") {
      const r = () => row() as Extract<Row, { kind: "section" }>;
      return (
        <View class="px-3 pb-1.5 pt-4">
          <Text
            class="text-[12px] font-semibold uppercase leading-4"
            style={{ color: colors().muted }}
          >
            {r().label}
          </Text>
        </View>
      );
    }
    if (kind === "empty") {
      return (
        <View class="px-4 py-5">
          <Text class="text-[14px]" style={{ color: colors().muted }}>
            No conversations match
          </Text>
        </View>
      );
    }
    if (kind === "hidden") {
      const r = () => row() as Extract<Row, { kind: "hidden" }>;
      return (
        <View
          role="button"
          onPress={() => toggleHidden(r().label)}
          class="rounded-lg px-4 py-2"
        >
          <Text class="text-[13px] font-semibold" style={{ color: colors().accent }}>
            {r().showHidden ? "Show fewer" : `Show ${r().hidden} hidden`}
          </Text>
        </View>
      );
    }
    const channel = () => (row() as Extract<Row, { kind: "channel" }>).channel;
    return (
      <ChannelRow
        channel={channel}
        title={() => displayName(channel(), props.users(), props.selfId())}
        selected={() => props.selectedId() === channel().id}
        rowHeight={props.rowHeight}
        colors={colors}
        users={props.users}
        actions={props.actions}
        onSelect={() => props.onSelect(channel().id)}
        onNewSection={() => {
          sectionName.set("");
          sectionDialog.set({ channelId: channel().id });
        }}
        onLeave={() => leaveDialog.set(channel())}
      />
    );
  };

  return (
    <View class="flex-1" style={{ backgroundColor: colors().sidebar }} testID="sidebar">
      <View class="h-[52px] justify-center px-4">
        <Text
          class="text-[15px] font-bold leading-5"
          style={{ color: colors().text, numberOfLines: 1 }}
        >
          {props.teamName() || "Lax"}
        </Text>
      </View>
      <View class="px-3 pb-2">
        <View
          class="flex-row items-center rounded-md border px-2"
          style={{ borderColor: colors().border, backgroundColor: colors().surface }}
        >
          <Input
            value={filter()}
            onChange={({ value }) => filter.set(value)}
            placeholder="Find a conversation…"
            class="flex-1 py-1.5 text-[13px]"
            style={{ color: colors().text }}
            testID="sidebar-filter"
          />
          {filter() ? (
            <View role="button" onPress={() => filter.set("")} class="px-1">
              <Text class="text-[12px]" style={{ color: colors().muted }}>
                ✕
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      <Scroll class="flex-1" contentClass="px-2 pb-4">
        <Each
          of={rows()}
          key={(r) => {
            if (r.kind === "nav") return `nav-${r.view}`;
            if (r.kind === "section") return `sec-${r.key}`;
            if (r.kind === "channel") return `${r.sectionKey}-${r.channel.id}`;
            if (r.kind === "hidden") return `hid-${r.sectionKey}`;
            return "empty";
          }}
        >
          {(row) => renderRow(row)}
        </Each>
      </Scroll>

      <Dialog
        open={sectionDialog() != null}
        closeOnEscape
        closeOnBackdropPress
        onOpenChange={({ open }) => {
          if (!open) sectionDialog.set(null);
        }}
        backdropClass="bg-black/40"
        class="w-[360px] rounded-xl p-5 shadow-xl"
        style={{ backgroundColor: colors().surface }}
      >
        <Text class="text-lg font-bold" style={{ color: colors().text }}>
          Move to new section
        </Text>
        <Text class="mt-2 text-[13px]" style={{ color: colors().muted }}>
          Name the section this conversation goes in.
        </Text>
        <Input
          value={sectionName()}
          onChange={({ value }) => sectionName.set(value)}
          onSubmit={() => {
            const name = sectionName().trim();
            const d = sectionDialog();
            if (!name || !d) return;
            props.actions.onOp(d.channelId, "newSection", name);
            sectionDialog.set(null);
          }}
          placeholder="Section name"
          class="mt-3 rounded-md border px-3 py-2 text-[14px]"
          style={{ borderColor: colors().border, color: colors().text }}
        />
        <View class="mt-4 flex-row justify-end gap-2">
          <View role="button" onPress={() => sectionDialog.set(null)} class="rounded-md px-3 py-2">
            <Text style={{ color: colors().text }}>Cancel</Text>
          </View>
          <View
            role="button"
            onPress={() => {
              const name = sectionName().trim();
              const d = sectionDialog();
              if (!name || !d) return;
              props.actions.onOp(d.channelId, "newSection", name);
              sectionDialog.set(null);
            }}
            class="rounded-md px-3 py-2"
            style={{ backgroundColor: colors().success }}
          >
            <Text class="font-semibold text-white">Create</Text>
          </View>
        </View>
      </Dialog>

      <Dialog
        open={leaveDialog() != null}
        closeOnEscape
        closeOnBackdropPress
        onOpenChange={({ open }) => {
          if (!open) leaveDialog.set(null);
        }}
        backdropClass="bg-black/40"
        class="w-[360px] rounded-xl p-5 shadow-xl"
        style={{ backgroundColor: colors().surface }}
      >
        <Text class="text-lg font-bold" style={{ color: colors().text }}>
          {`Leave #${leaveDialog()?.name ?? ""}?`}
        </Text>
        <Text class="mt-2 text-[14px]" style={{ color: colors().muted }}>
          {leaveDialog()?.kind === "private"
            ? "This is a private channel: you can only join it again if someone invites you."
            : "You can join it again later from the channel list."}
        </Text>
        <View class="mt-4 flex-row justify-end gap-2">
          <View
            role="button"
            onPress={() => {
              const ch = leaveDialog();
              if (ch) props.actions.onOp(ch.id, "leave");
              leaveDialog.set(null);
            }}
            class="rounded-md px-3 py-2"
            style={{ backgroundColor: colors().danger }}
          >
            <Text class="font-semibold text-white">Leave channel</Text>
          </View>
          <View role="button" onPress={() => leaveDialog.set(null)} class="rounded-md px-3 py-2">
            <Text style={{ color: colors().text }}>Cancel</Text>
          </View>
        </View>
      </Dialog>
    </View>
  );
}

function ChannelRow(props: {
  channel: () => Channel;
  title: () => string;
  selected: () => boolean;
  rowHeight: () => number;
  colors: () => ThemeColors;
  users: () => Record<string, User>;
  actions: ChannelActions;
  onSelect: () => void;
  onNewSection: () => void;
  onLeave: () => void;
}) {
  const colors = props.colors;
  const ch = props.channel;
  // A row keeps its conversation, so its kind never changes
  const kind = ch().kind;
  const isChannel = kind === "channel" || kind === "private";
  const noun = isChannel ? "channel" : "conversation";
  const unread = () => ch().unread;
  const mentions = () => ch().mentions;
  const tone = () => (unread() || props.selected() ? colors().text : colors().muted);
  const user = () => {
    const id = ch().userId;
    return id ? props.users()[id] : undefined;
  };
  const label = () => (isChannel && ch().name ? ch().name : props.title());
  const muted = () => isMuted(props.actions.notify(), ch().id, Math.floor(epochMs() / 1000));
  const mode = () => notifyModeFor(props.actions.notify(), ch());
  const starred = () => ch().place === "starred";
  // The peer's status emoji after their name (custom emoji have no glyph here)
  const statusGlyph = () => {
    const name = kind === "im" ? (user()?.statusEmoji ?? "").replaceAll(":", "") : "";
    return name ? emojiForReaction(name) : null;
  };

  const icon = () => {
    if (kind === "im") {
      return (
        <View class="relative size-6">
          <Avatar
            name={props.title()}
            src={user()?.image || undefined}
            class="size-6"
            imageClass="rounded-md"
            fallbackClass="items-center justify-center rounded-md text-[11px] font-semibold text-white"
            fallbackStyle={{ backgroundColor: colors().accent }}
          />
          <View
            class="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border"
            style={{
              backgroundColor: user()?.online ? "#2BAC76" : "#ABABAD",
              borderColor: colors().sidebar,
            }}
            testID={`presence-${ch().userId ?? ch().id}`}
          />
        </View>
      );
    }
    if (kind === "mpim") return <Text style={{ color: tone() }}>👥</Text>;
    if (kind === "private") return <Text style={{ color: tone() }}>🔒</Text>;
    return (
      <View
        class="size-6 items-center justify-center rounded-md"
        style={{ backgroundColor: colors().hover }}
      >
        <Text class="text-[14px] font-semibold leading-5" style={{ color: colors().text }}>
          #
        </Text>
      </View>
    );
  };

  return (
    <ContextMenu
      popupClass="min-w-[200px] rounded-lg border py-1 shadow-lg"
      popupStyle={{ borderColor: colors().border, backgroundColor: colors().surface }}
      trigger={
        <View
          role="button"
          onPress={props.onSelect}
          testID={`chan-${ch().id}`}
          class="flex-row items-center gap-2.5 rounded-lg px-3"
          style={{
            height: props.rowHeight(),
            backgroundColor: props.selected() ? colors().hover : undefined,
          }}
        >
          <View class="w-6 items-center justify-center">{icon()}</View>
          <Text
            class={`flex-1 text-[14px] leading-5 ${unread() ? "font-bold" : ""}`}
            style={{
              color: tone(),
              fontWeight: unread() ? "700" : "400",
              numberOfLines: 1,
            }}
          >
            {label()}
          </Text>
          {statusGlyph() ? (
            <Text class="text-[14px]" tooltip={user()?.statusText || undefined}>
              {statusGlyph()}
            </Text>
          ) : null}
          {mentions() > 0 ? (
            <View
              class="min-w-[18px] items-center rounded-full px-1.5 py-0.5"
              style={{ backgroundColor: colors().danger }}
            >
              <Text class="text-[11px] font-bold text-white">{String(mentions())}</Text>
            </View>
          ) : unread() ? (
            <View class="size-2 rounded-full" style={{ backgroundColor: colors().primary }} />
          ) : null}
        </View>
      }
    >
      <MenuItem disabled class="px-3 py-1">
        <Text class="text-[12px]" style={{ color: colors().muted }}>
          Conversation details
        </Text>
      </MenuItem>
      <MenuItem
        class="px-3 py-2 hover:bg-black/5"
        onSelect={() => props.actions.onInspect(ch(), "details")}
      >
        <Text style={{ color: colors().text }}>View conversation details</Text>
      </MenuItem>
      <MenuItem
        class="px-3 py-2 hover:bg-black/5"
        onSelect={() => props.actions.onInspect(ch(), "search")}
      >
        <Text style={{ color: colors().text }}>Search in conversation</Text>
      </MenuItem>
      <MenuSeparator class="my-1 h-px bg-black/10" />
      <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={() => props.actions.onCopyName(ch())}>
        <Text style={{ color: colors().text }}>Copy name</Text>
      </MenuItem>
      <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={() => props.actions.onCopyLink(ch())}>
        <Text style={{ color: colors().text }}>Copy link</Text>
      </MenuItem>
      <MenuItem
        class="px-3 py-2 hover:bg-black/5"
        onSelect={() => props.actions.onOp(ch().id, starred() ? "unstar" : "star")}
      >
        <Text style={{ color: colors().text }}>
          {`${starred() ? "Unstar" : "Star"} ${noun}`}
        </Text>
      </MenuItem>
      <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={props.onNewSection}>
        <Text style={{ color: colors().text }}>Move to new section</Text>
      </MenuItem>
      <MenuSeparator class="my-1 h-px bg-black/10" />
      {isChannel ? (
        <>
          <MenuItem disabled class="px-3 py-1">
            <Text class="text-[12px]" style={{ color: colors().muted }}>
              Notify you about…
            </Text>
          </MenuItem>
          <MenuItem
            class="px-3 py-2 hover:bg-black/5"
            onSelect={() => props.actions.onOp(ch().id, "notifyAll")}
          >
            <Text style={{ color: colors().text }}>
              {!muted() && mode() === "everything" ? "✓  All new posts" : "All new posts"}
            </Text>
          </MenuItem>
          <MenuItem
            class="px-3 py-2 hover:bg-black/5"
            onSelect={() => props.actions.onOp(ch().id, "notifyMentions")}
          >
            <Text style={{ color: colors().text }}>
              {!muted() && mode() !== "everything" ? "✓  Just mentions" : "Just mentions"}
            </Text>
          </MenuItem>
          <MenuItem
            class="px-3 py-2 hover:bg-black/5"
            onSelect={() => props.actions.onOp(ch().id, muted() ? "unmute" : "mute")}
          >
            <Text style={{ color: colors().text }}>
              {muted() ? "✓  Mute channel" : "Mute channel"}
            </Text>
          </MenuItem>
          <MenuSeparator class="my-1 h-px bg-black/10" />
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={props.onLeave}>
            <Text style={{ color: colors().danger }}>Leave channel</Text>
          </MenuItem>
        </>
      ) : (
        <MenuItem
          class="px-3 py-2 hover:bg-black/5"
          onSelect={() => props.actions.onOp(ch().id, "close")}
        >
          <Text style={{ color: colors().danger }}>Close conversation</Text>
        </MenuItem>
      )}
    </ContextMenu>
  );
}
