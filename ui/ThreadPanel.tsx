import { Scroll, signal, Text, View, type PickedFile } from "nsh";
import {
  tsClose,
  type Channel,
  type Thread,
  type User,
} from "../models";
import { Composer } from "./Composer";
import { MessageRow, type MessageRowActions } from "./MessageRow";
import { basename } from "./pendingFiles";
import type { ThemeColors } from "./theme";

export function ThreadPanel(props: {
  thread: () => Thread;
  users: () => Record<string, User>;
  channels?: () => Channel[];
  chatSize: () => number;
  chatFont: () => string;
  colors: () => ThemeColors;
  actions: MessageRowActions;
  pendingFiles?: () => string[];
  onPendingChange?: (paths: string[]) => void;
  onFileDrop?: (uris: string[]) => void;
  onPasteFiles?: (files: File[], uris: string[]) => void;
  onPickFiles?: (files: PickedFile[]) => void;
  onClose: () => void;
  onSend: (text: string) => void;
}) {
  const draft = signal("");
  const colors = props.colors;
  const pending = () => props.pendingFiles?.() ?? [];
  const channelId = () => props.thread().channel;
  const channelKind = () =>
    props.channels?.().find((c) => c.id === channelId())?.kind;
  const resolveChannel = (id: string) =>
    props.channels?.().find((c) => c.id === id)?.name ?? null;

  const send = (expanded?: string) => {
    const text = (expanded ?? draft()).trim();
    if (!text && pending().length === 0) return;
    props.onSend(text);
    draft.set("");
  };

  return (
    <View
      class="relative w-[360px] border-l"
      style={{ backgroundColor: colors().background, borderColor: colors().border }}
      testID="thread-panel"
      onFileDrop={(e) => props.onFileDrop?.(e.uris)}
    >
      <View
        class="h-[52px] flex-row items-center border-b px-4"
        style={{ backgroundColor: colors().surface, borderColor: colors().border }}
      >
        <Text class="flex-1 text-[15px] font-semibold" style={{ color: colors().text }}>
          Thread
        </Text>
        <View
          role="button"
          onPress={props.onClose}
          class="size-7 items-center justify-center rounded-md hover:bg-black/5"
          accessibilityLabel="Close thread"
        >
          <Text style={{ color: colors().muted }}>✕</Text>
        </View>
      </View>
      {!props.thread().loaded ? (
        <View class="flex-1 items-center justify-center">
          <Text style={{ color: colors().muted }}>Loading…</Text>
        </View>
      ) : (
        <Scroll class="flex-1" contentClass="gap-0 px-2 py-2">
          <Each of={props.thread().messages} key={(m) => m.ts}>
            {(m, i) => {
              const msgs = props.thread().messages;
              const idx = i();
              const prev = idx > 0 ? msgs[idx - 1] : null;
              const msg = m();
              const grouped =
                !!prev && prev.user === msg.user && tsClose(prev.ts, msg.ts);
              return (
                <MessageRow
                  message={msg}
                  grouped={grouped}
                  users={props.users()}
                  channels={props.channels ?? (() => [])}
                  colors={colors}
                  chatSize={props.chatSize()}
                  chatFont={props.chatFont()}
                  actions={props.actions}
                  channelId={channelId()}
                  channelKind={channelKind()}
                  inThread
                  showReplyCount={false}
                  resolveChannel={resolveChannel}
                />
              );
            }}
          </Each>
        </Scroll>
      )}
      {pending().length > 0 ? (
        <View class="flex-row flex-wrap items-center gap-2 px-3 pb-1" testID="thread-pending">
          <Each of={pending().slice(0, 3)} key={(p) => p}>
            {(p, i) => (
              <View
                class="flex-row items-center gap-1 rounded-lg border px-2 py-0.5"
                style={{ borderColor: colors().border, backgroundColor: colors().surface }}
              >
                <Text class="text-[12px]" style={{ color: colors().text, numberOfLines: 1 }}>
                  {`📎 ${basename(p())}`}
                </Text>
                <View
                  role="button"
                  onPress={() => {
                    const next = pending().filter((_, j) => j !== i());
                    props.onPendingChange?.(next);
                  }}
                >
                  <Text class="text-[10px]" style={{ color: colors().muted }}>
                    ✕
                  </Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      ) : null}
      <View class="px-3 pb-3 pt-1">
        <Composer
          value={() => draft()}
          onChange={(v) => draft.set(v)}
          onSend={send}
          canSendEmpty={pending().length > 0}
          placeholder={() => "Reply…"}
          colors={colors}
          fontFamily={props.chatFont}
          users={props.users}
          channels={props.channels}
          onPasteFiles={props.onPasteFiles}
              onPickFiles={props.onPickFiles}
          testID="thread-composer"
        />
      </View>
    </View>
  );
}
