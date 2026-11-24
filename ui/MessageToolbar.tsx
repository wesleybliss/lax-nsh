import { Scroll, signal, Text, View } from "nsh";
import { Dialog, EmojiPicker, Input, Menu, MenuItem, MenuSeparator } from "nsh/base";
import { displayName, type Channel, type User } from "../models";
import { emojiLookup, emojiNameForGlyph } from "../slack/emoji";
import { RECENT_DEFAULTS } from "./recents";
import type { ThemeColors } from "./theme";

export type MessageToolbarActions = {
  onReact: (name: string) => void;
  onReply: () => void;
  /** Zig: DM hover toolbar has a same-channel Reply (permalink into the DM). */
  onReplyInPlace?: () => void;
  isDm?: boolean;
  inThread?: boolean;
  onForward: (destChannelId: string) => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onSave: () => void;
  onMarkUnread: () => void;
  onCopyLink: () => void;
  onCopyText: () => void;
  mine: boolean;
  /** Preview text for delete confirmation. */
  previewText?: string;
  recentEmoji: () => string[];
  channels: () => Channel[];
  users: () => Record<string, User>;
  selfId: () => string;
};

export function MessageToolbar(props: {
  colors: () => ThemeColors;
  actions: MessageToolbarActions;
  visible: () => boolean;
  /** Called when any popover opens/closes so the parent can pin the toolbar. */
  onHoldChange?: (hold: boolean) => void;
}) {
  const pickerOpen = signal(false);
  const forwardOpen = signal(false);
  const deleteOpen = signal(false);
  const forwardQuery = signal("");
  const colors = props.colors;
  const a = props.actions;

  const setHold = (open: boolean) => props.onHoldChange?.(open);

  const quick = () => {
    const top = a.recentEmoji();
    return top.length > 0 ? top.slice(0, 3) : [...RECENT_DEFAULTS];
  };

  const dests = () => {
    const q = forwardQuery().trim().toLowerCase().replace(/^#/, "");
    const users = a.users();
    const selfId = a.selfId();
    return a
      .channels()
      .filter((ch) => {
        // Zig: skip unlisted IMs / apps where possible
        if (ch.kind === "im" && !ch.listed) return false;
        const name = displayName(ch, users, selfId).toLowerCase();
        return !q || name.includes(q) || ch.name.toLowerCase().includes(q);
      })
      .slice(0, 40);
  };

  const labelFor = (ch: Channel) => {
    const name = displayName(ch, a.users(), a.selfId());
    if (ch.kind === "channel") return `#${name}`;
    if (ch.kind === "private") return `🔒 ${name}`;
    return name;
  };

  const held = () =>
    props.visible() || pickerOpen() || forwardOpen() || deleteOpen();

  return (
    <View
      class={
        held()
          ? "absolute right-2 top-1 z-10 flex-row items-center gap-0.5 rounded-[10px] border px-1 py-0.5"
          : "absolute right-2 top-1 z-10 hidden flex-row items-center gap-0.5 rounded-[10px] border px-1 py-0.5 group-hover:flex"
      }
      style={{ backgroundColor: colors().surface, borderColor: colors().border }}
    >
      <Each of={quick()} key={(n) => n}>
        {(name) => (
          <View
            role="button"
            tooltip={`:${name()}:`}
            onPress={() => a.onReact(name())}
            class="size-7 items-center justify-center rounded-md hover:bg-black/5"
          >
            <Text class="text-[15px]">{emojiLookup(name()) ?? name()}</Text>
          </View>
        )}
      </Each>
      <View
        role="button"
        tooltip="Add reaction"
        onPress={() => {
          pickerOpen.set(true);
          setHold(true);
        }}
        class="size-7 items-center justify-center rounded-md hover:bg-black/5"
        testID="react-picker"
      >
        <Text class="text-[14px]">🙂</Text>
      </View>
      {a.isDm && a.onReplyInPlace ? (
        <View
          role="button"
          tooltip="Reply"
          onPress={a.onReplyInPlace}
          class="size-7 items-center justify-center rounded-md hover:bg-black/5"
          testID="reply-dm"
        >
          <Text class="text-[14px]">↩</Text>
        </View>
      ) : null}
      {!a.inThread ? (
        <View
          role="button"
          tooltip="Reply in thread"
          onPress={a.onReply}
          class="size-7 items-center justify-center rounded-md hover:bg-black/5"
          testID="reply-thread"
        >
          <Text class="text-[14px]">💬</Text>
        </View>
      ) : null}
      <View
        role="button"
        tooltip="Forward message"
        onPress={() => {
          forwardQuery.set("");
          forwardOpen.set(true);
          setHold(true);
        }}
        class="size-7 items-center justify-center rounded-md hover:bg-black/5"
        testID="forward"
      >
        <Text class="text-[14px]">↗</Text>
      </View>
      <Menu
        placement="bottom"
        align="end"
        popupClass="min-w-[180px] rounded-lg border py-1 shadow-lg"
        popupStyle={{ borderColor: colors().border, backgroundColor: colors().surface }}
        trigger={
          <View
            role="button"
            tooltip="More actions"
            class="size-7 items-center justify-center rounded-md hover:bg-black/5"
            testID="msg-more"
          >
            <Text class="text-[14px]">⋮</Text>
          </View>
        }
      >
        {a.mine ? (
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={() => a.onEdit?.()}>
            <Text style={{ color: colors().text }}>Edit message</Text>
          </MenuItem>
        ) : null}
        {!a.inThread ? (
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={a.onMarkUnread}>
            <Text style={{ color: colors().text }}>Mark unread</Text>
          </MenuItem>
        ) : null}
        <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={a.onSave}>
          <Text style={{ color: colors().text }}>Add to saved</Text>
        </MenuItem>
        <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={a.onCopyLink}>
          <Text style={{ color: colors().text }}>Copy link</Text>
        </MenuItem>
        <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={a.onCopyText}>
          <Text style={{ color: colors().text }}>Copy message</Text>
        </MenuItem>
        {a.mine ? (
          <>
            <MenuSeparator class="my-1 h-px bg-black/10" />
            <MenuItem
              class="px-3 py-2 hover:bg-black/5"
              onSelect={() => {
                deleteOpen.set(true);
                setHold(true);
              }}
            >
              <Text style={{ color: colors().danger }}>Delete message…</Text>
            </MenuItem>
          </>
        ) : null}
      </Menu>

      <Dialog
        open={pickerOpen()}
        closeOnEscape
        closeOnBackdropPress
        onOpenChange={({ open }) => {
          pickerOpen.set(open);
          setHold(open);
        }}
        backdropClass="bg-black/20"
        class="w-[360px] rounded-xl p-3 shadow-xl"
        style={{ backgroundColor: colors().surface }}
        accessibilityLabel="Emoji picker"
      >
        <EmojiPicker
          autoFocus
          searchable
          columns={8}
          class="h-[320px]"
          searchClass="mb-2 rounded-md border px-2 py-1.5 text-[14px]"
          searchStyle={{ borderColor: colors().border, color: colors().text }}
          itemClass="size-9 items-center justify-center rounded-md hover:bg-black/5"
          onSelect={({ emoji }) => {
            const name = emojiNameForGlyph(emoji) ?? emoji;
            a.onReact(name);
            pickerOpen.set(false);
            setHold(false);
          }}
          onCancel={() => {
            pickerOpen.set(false);
            setHold(false);
          }}
        />
      </Dialog>

      <Dialog
        open={forwardOpen()}
        closeOnEscape
        closeOnBackdropPress
        onOpenChange={({ open }) => {
          forwardOpen.set(open);
          setHold(open);
        }}
        backdropClass="bg-black/20"
        class="w-[320px] rounded-xl p-3 shadow-xl"
        style={{ backgroundColor: colors().surface }}
        accessibilityLabel="Forward message"
      >
        <Text class="mb-2 text-[14px] font-semibold" style={{ color: colors().text }}>
          Forward to…
        </Text>
        <Input
          value={forwardQuery()}
          onChange={({ value }) => forwardQuery.set(value)}
          placeholder="Search conversations"
          class="mb-2 rounded-md border px-2 py-1.5 text-[14px]"
          style={{ borderColor: colors().border, color: colors().text }}
          testID="forward-search"
        />
        <Scroll class="max-h-[280px]" contentClass="gap-0.5">
          <Each of={dests()} key={(c) => c.id}>
            {(ch) => (
              <View
                role="button"
                class="rounded-md px-3 py-2 hover:bg-black/5"
                onPress={() => {
                  a.onForward(ch().id);
                  forwardOpen.set(false);
                  setHold(false);
                }}
              >
                <Text class="text-[14px]" style={{ color: colors().text }}>
                  {labelFor(ch())}
                </Text>
              </View>
            )}
          </Each>
        </Scroll>
      </Dialog>

      <Dialog
        open={deleteOpen()}
        closeOnEscape
        closeOnBackdropPress
        onOpenChange={({ open }) => {
          deleteOpen.set(open);
          setHold(open);
        }}
        backdropClass="bg-black/30"
        class="w-[360px] rounded-xl p-4 shadow-xl"
        style={{ backgroundColor: colors().surface }}
        accessibilityLabel="Delete message"
      >
        <Text class="text-[15px] font-semibold" style={{ color: colors().text }}>
          Delete message?
        </Text>
        {a.previewText ? (
          <View
            class="mt-3 rounded-lg border px-3 py-2"
            style={{ borderColor: colors().border, backgroundColor: colors().rail }}
          >
            <Text class="text-[13px]" style={{ color: colors().muted, numberOfLines: 4 }}>
              {a.previewText}
            </Text>
          </View>
        ) : null}
        <View class="mt-4 flex-row justify-end gap-2">
          <View
            role="button"
            onPress={() => {
              deleteOpen.set(false);
              setHold(false);
            }}
            class="rounded-md border px-3 py-1.5"
            style={{ borderColor: colors().border }}
          >
            <Text style={{ color: colors().text }}>Cancel</Text>
          </View>
          <View
            role="button"
            onPress={() => {
              a.onDelete?.();
              deleteOpen.set(false);
              setHold(false);
            }}
            class="rounded-md px-3 py-1.5"
            style={{ backgroundColor: colors().danger }}
            testID="confirm-delete"
          >
            <Text class="font-semibold text-white">Delete</Text>
          </View>
        </View>
      </Dialog>
    </View>
  );
}
