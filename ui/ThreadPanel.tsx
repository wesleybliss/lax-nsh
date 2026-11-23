import { Scroll, signal, Text, View } from "nsh";
import { Avatar } from "nsh/base";
import {
  formatClock,
  tsClose,
  type Channel,
  type Thread,
  type User,
} from "../models";
import { MrkdwnText } from "../slack/mrkdwn";
import { Composer } from "./Composer";
import type { ThemeColors } from "./theme";

export function ThreadPanel(props: {
  thread: () => Thread;
  users: () => Record<string, User>;
  channels?: () => Channel[];
  chatSize: () => number;
  chatFont: () => string;
  colors: () => ThemeColors;
  onClose: () => void;
  onSend: (text: string) => void;
}) {
  const draft = signal("");
  const colors = props.colors;

  const send = (expanded?: string) => {
    const text = (expanded ?? draft()).trim();
    if (!text) return;
    props.onSend(text);
    draft.set("");
  };

  return (
    <View
      class="w-[360px] border-l"
      style={{ backgroundColor: colors().background, borderColor: colors().border }}
      testID="thread-panel"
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
        <Scroll class="flex-1" contentClass="gap-1 px-4 py-3">
          <Each of={props.thread().messages} key={(m) => m.ts}>
            {(m, i) => {
              const msgs = props.thread().messages;
              const idx = i();
              const prev = idx > 0 ? msgs[idx - 1] : null;
              const msg = m();
              const grouped =
                !!prev && prev.user === msg.user && tsClose(prev.ts, msg.ts);
              const author =
                msg.botName ??
                (msg.user ? props.users()[msg.user]?.name : null) ??
                msg.user ??
                "system";
              const authorUser = msg.user ? props.users()[msg.user] : undefined;
              return (
                <View
                  class="flex-row gap-3"
                  style={{ paddingTop: grouped ? 2 : 12 }}
                >
                  {grouped ? (
                    <View class="w-8" />
                  ) : (
                    <Avatar
                      name={author}
                      src={authorUser?.image || undefined}
                      class="size-8"
                      imageClass="rounded-lg"
                      fallbackClass="items-center justify-center rounded-lg text-xs font-semibold text-white"
                      fallbackStyle={{ backgroundColor: colors().accent }}
                    />
                  )}
                  <View class="min-w-0 flex-1 gap-0.5">
                    {!grouped ? (
                      <View class="flex-row items-baseline gap-2">
                        <Text
                          class="text-[13px] font-semibold"
                          style={{ color: colors().text }}
                        >
                          {author}
                        </Text>
                        <Text class="text-[11px]" style={{ color: colors().muted }}>
                          {formatClock(msg.ts)}
                        </Text>
                      </View>
                    ) : null}
                    <MrkdwnText
                      text={msg.text}
                      accent={colors().accent}
                      fontSize={props.chatSize()}
                      fontFamily={props.chatFont()}
                      resolveUser={(id) => props.users()[id]?.name}
                    />
                  </View>
                </View>
              );
            }}
          </Each>
        </Scroll>
      )}
      <View class="px-3 pb-3 pt-1">
        <Composer
          value={() => draft()}
          onChange={(v) => draft.set(v)}
          onSend={send}
          placeholder={() => "Reply…"}
          colors={colors}
          fontFamily={props.chatFont}
          users={props.users}
          channels={props.channels}
          testID="thread-composer"
        />
      </View>
    </View>
  );
}
