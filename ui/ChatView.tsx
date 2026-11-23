import { Clipboard, List, signal, Text, View } from "nsh";
import { Avatar, Input } from "nsh/base";
import {
  channelTitle,
  formatClock,
  isThreadReply,
  permalink,
  tsClose,
  type Channel,
  type Message,
  type User,
} from "../models";
import { emojiForReaction, emojiNameForGlyph } from "../slack/emoji";
import { MrkdwnText } from "../slack/mrkdwn";
import { Attachments } from "./Attachments";
import { Composer } from "./Composer";
import { MessageToolbar } from "./MessageToolbar";
import { basename } from "./pendingFiles";
import type { ThemeColors } from "./theme";

export type MessageActions = {
  selfId: () => string;
  teamUrl: () => string;
  channels: () => Channel[];
  recentEmoji: () => string[];
  onOpenThread: (ts: string) => void;
  onReact: (ts: string, name: string, add: boolean) => void;
  onEdit: (ts: string, text: string) => void;
  onDelete: (ts: string) => void;
  onSave: (ts: string) => void;
  onMarkUnread: (ts: string) => void;
  onCopyLink: (ts: string) => void;
  onForward: (ts: string, destChannelId: string) => void;
  downloadFile?: (url: string) => Promise<Uint8Array>;
};

export function ChatView(props: {
  channel: () => Channel | null;
  users: () => Record<string, User>;
  channels: () => Channel[];
  teamName: () => string;
  connectionLabel: () => string;
  chatSize: () => number;
  chatFont: () => string;
  draft: () => string;
  onDraftChange: (v: string) => void;
  onSend: (text: string) => void;
  onLoadOlder: () => void;
  colors: () => ThemeColors;
  actions: MessageActions;
  pendingFiles?: () => string[];
  onPendingChange?: (paths: string[]) => void;
  onFileDrop?: (uris: string[]) => void;
  onPasteFiles?: (files: File[], uris: string[]) => void;
}) {
  const colors = props.colors;
  const editingTs = signal<string | null>(null);
  const editText = signal("");

  const inverted = (): Message[] => {
    const ch = props.channel();
    if (!ch) return [];
    return [...ch.messages].reverse();
  };

  const title = () => channelTitle(props.channel(), props.users());
  const resolveChannel = (id: string) =>
    props.channels().find((c) => c.id === id)?.name ?? null;

  const typingLabel = () => {
    const ch = props.channel();
    if (!ch || ch.typing.length === 0) return "";
    const names = ch.typing.map((t) => props.users()[t.user]?.name ?? t.user);
    if (names.length === 1) return `${names[0]} is typing…`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
    return "Several people are typing…";
  };

  const pending = () => props.pendingFiles?.() ?? [];

  return (
    <View
      class="flex-1"
      style={{ backgroundColor: colors().background }}
      testID="chat"
      onFileDrop={(e) => props.onFileDrop?.(e.uris)}
    >
      <View
        class="h-[52px] justify-center border-b px-4"
        style={{ backgroundColor: colors().surface, borderColor: colors().border }}
      >
        <Text class="text-[15px] font-bold" style={{ color: colors().text, numberOfLines: 1 }}>
          {title()}
        </Text>
        <Text class="text-[12px]" style={{ color: colors().muted }}>
          {props.connectionLabel() || props.teamName()}
        </Text>
      </View>

      {!props.channel() ? (
        <View class="flex-1 items-center justify-center">
          <Text style={{ color: colors().muted }}>Select a conversation</Text>
        </View>
      ) : (
        <>
          <List
            each={inverted()}
            inverted
            estimatedItemSize={72}
            style={{ flex: 1 }}
            contentClass="px-4 py-2"
            keyExtractor={(m) => m.ts}
            testID="message-list"
            onLoadMore={() => {
              const ch = props.channel();
              if (ch?.hasOlder) props.onLoadOlder();
            }}
            empty={
              <View class="items-center justify-center py-16">
                <Text style={{ color: colors().muted }}>No messages yet</Text>
              </View>
            }
          >
            {(m, i) => {
              const msgs = inverted();
              const idx = i();
              const older = msgs[idx + 1];
              const msg = m();
              const grouped =
                !!older &&
                older.user === msg.user &&
                !isThreadReply(msg) &&
                tsClose(older.ts, msg.ts);
              return (
                <MessageRow
                  message={msg}
                  grouped={grouped}
                  users={props.users()}
                  channels={props.channels}
                  colors={colors}
                  chatSize={props.chatSize()}
                  chatFont={props.chatFont()}
                  editing={editingTs() === msg.ts}
                  editText={editText()}
                  onEditText={(v) => editText.set(v)}
                  onStartEdit={() => {
                    editingTs.set(msg.ts);
                    editText.set(msg.text);
                  }}
                  onCancelEdit={() => editingTs.set(null)}
                  onSaveEdit={() => {
                    const text = editText().trim();
                    if (!text) return;
                    props.actions.onEdit(msg.ts, text);
                    editingTs.set(null);
                  }}
                  actions={props.actions}
                  channelId={props.channel()!.id}
                  resolveChannel={resolveChannel}
                />
              );
            }}
          </List>
          {typingLabel() ? (
            <View class="px-5 py-1">
              <Text class="text-[12px]" style={{ color: colors().muted }}>
                {typingLabel()}
              </Text>
            </View>
          ) : null}
          {pending().length > 0 ? (
            <View class="flex-row flex-wrap items-center gap-2 px-5 pb-2" testID="pending-files">
              <Each of={pending().slice(0, 4)} key={(p) => p}>
                {(p, i) => (
                  <View
                    class="flex-row items-center gap-1.5 rounded-lg border px-3 py-1"
                    style={{ borderColor: colors().border, backgroundColor: colors().surface }}
                  >
                    <Text class="text-[13px]" style={{ color: colors().text, numberOfLines: 1 }}>
                      {`📎 ${basename(p())}`}
                    </Text>
                    <View
                      role="button"
                      onPress={() => {
                        const next = pending().filter((_, j) => j !== i());
                        props.onPendingChange?.(next);
                      }}
                    >
                      <Text class="text-[11px]" style={{ color: colors().muted }}>
                        ✕
                      </Text>
                    </View>
                  </View>
                )}
              </Each>
              {pending().length > 4 ? (
                <Text class="text-[13px]" style={{ color: colors().muted }}>
                  {`+${pending().length - 4} more`}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View class="px-3 pb-3 pt-1">
            <Composer
              value={props.draft}
              onChange={props.onDraftChange}
              onSend={(text) => props.onSend(text)}
              canSendEmpty={pending().length > 0}
              placeholder={() => `Message ${title()}`}
              colors={colors}
              fontFamily={props.chatFont}
              users={props.users}
              channels={props.channels}
              onPasteFiles={props.onPasteFiles}
            />
          </View>
        </>
      )}
    </View>
  );
}

function MessageRow(props: {
  message: Message;
  grouped: boolean;
  users: Record<string, User>;
  channels: () => Channel[];
  colors: () => ThemeColors;
  chatSize: number;
  chatFont: string;
  editing: boolean;
  editText: string;
  onEditText: (v: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  actions: MessageActions;
  channelId: string;
  resolveChannel: (id: string) => string | null;
}) {
  const colors = props.colors;
  const m = props.message;
  const authorUser = m.user ? props.users[m.user] : undefined;
  const author =
    m.botName ?? (m.user ? props.users[m.user]?.name : null) ?? m.user ?? "system";
  const mine = !!m.user && m.user === props.actions.selfId();
  const mineReact = (name: string) => m.reactions.some((r) => r.name === name && r.mine);

  return (
    <View
      class="group relative flex-row gap-3 px-1 py-0.5 hover:bg-black/5"
      style={{ paddingTop: props.grouped ? 2 : 12 }}
      testID={`msg-${m.ts}`}
    >
      {props.grouped ? (
        <View class="w-9" />
      ) : (
        <Avatar
          name={author}
          src={authorUser?.image || undefined}
          class="mt-0.5 size-9"
          imageClass="rounded-lg"
          fallbackClass="items-center justify-center rounded-lg text-sm font-semibold text-white"
          fallbackStyle={{ backgroundColor: colors().accent }}
        />
      )}
      <View class="min-w-0 flex-1 gap-0.5 pr-10">
        {!props.grouped ? (
          <View class="flex-row items-baseline gap-2">
            <Text class="text-[14px] font-semibold" style={{ color: colors().text }}>
              {author}
            </Text>
            <Text class="text-[12px]" style={{ color: colors().muted }}>
              {formatClock(m.ts)}
            </Text>
          </View>
        ) : null}
        {props.editing ? (
          <View class="gap-2">
            <Input
              value={props.editText}
              onChange={({ value }) => props.onEditText(value)}
              multiline
              class="rounded-md border px-2 py-1.5 text-[15px]"
              style={{
                borderColor: colors().border,
                color: colors().text,
                fontSize: props.chatSize,
                fontFamily: props.chatFont || undefined,
              }}
            />
            <View class="flex-row gap-3">
              <View role="button" onPress={props.onSaveEdit}>
                <Text class="text-[13px] font-semibold" style={{ color: colors().accent }}>
                  Save
                </Text>
              </View>
              <View role="button" onPress={props.onCancelEdit}>
                <Text class="text-[13px]" style={{ color: colors().muted }}>
                  Cancel
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <MrkdwnText
            text={m.text}
            class="leading-5"
            accent={colors().accent}
            fontSize={props.chatSize}
            fontFamily={props.chatFont}
            resolveUser={(id) => props.users[id]?.name}
            resolveChannel={props.resolveChannel}
          />
        )}
        <Attachments
          files={m.files}
          colors={colors}
          download={props.actions.downloadFile}
        />
        {m.reactions.length > 0 ? (
          <View class="mt-1 flex-row flex-wrap gap-1.5">
            <Each of={m.reactions} key={(r) => r.name}>
              {(r) => (
                <View
                  role="button"
                  onPress={() => props.actions.onReact(m.ts, r().name, !r().mine)}
                  class="flex-row items-center gap-1 rounded-lg px-2 py-0.5"
                  style={{
                    backgroundColor: r().mine ? colors().hover : colors().rail,
                  }}
                >
                  <Text class="text-[12px]">
                    {emojiForReaction(r().name) ?? `:${r().name}:`}
                  </Text>
                  <Text class="text-[12px]" style={{ color: colors().text }}>
                    {String(r().count)}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        ) : null}
        {m.replyCount > 0 ? (
          <View
            role="button"
            onPress={() => props.actions.onOpenThread(m.ts)}
            class="mt-1"
          >
            <Text class="text-[12px]" style={{ color: colors().accent }}>
              {`${m.replyCount} ${m.replyCount === 1 ? "reply" : "replies"}`}
            </Text>
          </View>
        ) : null}
      </View>
      <MessageToolbar
        colors={colors}
        visible={() => false}
        actions={{
          mine,
          recentEmoji: props.actions.recentEmoji,
          channels: props.actions.channels,
          users: () => props.users,
          selfId: props.actions.selfId,
          onReact: (name) => {
            const short = emojiNameForGlyph(name) ?? name;
            props.actions.onReact(m.ts, short, !mineReact(short));
          },
          onReply: () => props.actions.onOpenThread(m.ts),
          onForward: (dest) => props.actions.onForward(m.ts, dest),
          onEdit: props.onStartEdit,
          onDelete: () => props.actions.onDelete(m.ts),
          onSave: () => props.actions.onSave(m.ts),
          onMarkUnread: () => props.actions.onMarkUnread(m.ts),
          onCopyLink: () => {
            const link = permalink(props.actions.teamUrl(), props.channelId, m.ts);
            void Clipboard.writeText(link);
            props.actions.onCopyLink(m.ts);
          },
          onCopyText: () => {
            void Clipboard.writeText(m.text);
          },
        }}
      />
    </View>
  );
}
