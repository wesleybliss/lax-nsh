import { List, Text, View } from "nsh";
import {
  channelTitle,
  isThreadReply,
  permalink,
  tsClose,
  type Channel,
  type Message,
  type User,
} from "../models";
import { Composer } from "./Composer";
import { MessageRow, type MessageRowActions } from "./MessageRow";
import { basename } from "./pendingFiles";
import type { ThemeColors } from "./theme";

export type MessageActions = MessageRowActions & {
  connection?: () => "connecting" | "online" | "offline";
};

export function ChatView(props: {
  channel: () => Channel | null;
  users: () => Record<string, User>;
  channels: () => Channel[];
  teamName: () => string;
  connectionLabel: () => string;
  connection?: () => "connecting" | "online" | "offline";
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
  const conn = () => props.connection?.() ?? "online";
  const connDot = () => {
    switch (conn()) {
      case "online":
        return colors().success;
      case "connecting":
        return colors().muted;
      case "offline":
        return colors().danger;
    }
  };

  return (
    <View
      class="relative flex-1"
      style={{ backgroundColor: colors().background }}
      testID="chat"
      onFileDrop={(e) => props.onFileDrop?.(e.uris)}
    >
      <View
        class="h-[52px] flex-row items-center gap-2 border-b px-4"
        style={{ backgroundColor: colors().surface, borderColor: colors().border }}
      >
        <View class="min-w-0 flex-1 justify-center">
          <Text class="text-[15px] font-bold" style={{ color: colors().text, numberOfLines: 1 }}>
            {title()}
          </Text>
          <View class="flex-row items-center gap-1.5">
            <View
              class="size-2 rounded-full"
              style={{ backgroundColor: connDot() }}
              testID="connection-dot"
            />
            <Text class="text-[12px]" style={{ color: colors().muted }}>
              {props.connectionLabel() || props.teamName()}
            </Text>
          </View>
        </View>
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
                  actions={props.actions}
                  channelId={props.channel()!.id}
                  channelKind={props.channel()!.kind}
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

// Re-export for callers that still import MessageActions from ChatView
export type { MessageRowActions };
export { permalink };
