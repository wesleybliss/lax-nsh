import { Scroll, Text, View } from "nsh";
import {
  channelTitle,
  formatClock,
  topViewFeedKind,
  topViewLabel,
  type Channel,
  type FeedPage as FeedPageModel,
  type TopView,
  type User,
} from "../models";
import type { ThemeColors } from "./theme";

export function FeedPage(props: {
  topView: () => TopView;
  feed: () => FeedPageModel | null | undefined;
  channels: () => Channel[];
  users: () => Record<string, User>;
  colors: () => ThemeColors;
  onOpenEntry: (channelId: string, threadTs: string) => void;
}) {
  const colors = props.colors;
  const kind = () => topViewFeedKind(props.topView());
  const feed = props.feed;

  const body = () => {
    if (!kind()) {
      return (
        <View class="flex-1 items-center justify-center">
          <Text style={{ color: colors().muted }}>Coming soon</Text>
        </View>
      );
    }
    const page = feed();
    if (!page || !page.loaded) {
      return (
        <View class="flex-1 items-center justify-center">
          <Text style={{ color: colors().muted }}>Loading…</Text>
        </View>
      );
    }
    if (page.entries.length === 0) {
      const empty =
        kind() === "threads"
          ? "No threads yet"
          : kind() === "drafts"
            ? "No drafts or sent messages"
            : "Nothing saved";
      return (
        <View class="flex-1 items-center justify-center">
          <Text style={{ color: colors().muted }}>{empty}</Text>
        </View>
      );
    }
    return (
      <Scroll class="flex-1" contentClass="gap-2 px-6 py-3">
        <Each
          of={page.entries}
          key={(e) => `${e.channel}:${e.ts}:${e.note}`}
        >
          {(entry) => {
            const e = entry();
            const ch = props.channels().find((c) => c.id === e.channel) ?? null;
            return (
              <View
                role="button"
                onPress={() => {
                  if (ch) props.onOpenEntry(e.channel, e.threadTs);
                }}
                class="rounded-xl px-4 py-3"
                style={{ backgroundColor: colors().surface }}
                testID={`feed-${e.channel}-${e.ts}`}
              >
                <View class="flex-row items-center gap-2">
                  <Text
                    class="flex-1 text-[14px] font-semibold"
                    style={{ color: colors().text, numberOfLines: 1 }}
                  >
                    {channelTitle(ch, props.users())}
                  </Text>
                  {e.unread ? (
                    <View
                      class="size-2 rounded-full"
                      style={{ backgroundColor: colors().accent }}
                    />
                  ) : null}
                  <Text class="text-[12px]" style={{ color: colors().muted }}>
                    {formatClock(e.ts, "")}
                  </Text>
                </View>
                {e.note ? (
                  <Text class="mt-1 text-[12px]" style={{ color: colors().muted }}>
                    {e.note}
                  </Text>
                ) : null}
                <Text
                  class="mt-1 text-[14px]"
                  style={{ color: colors().text, numberOfLines: 3 }}
                >
                  {e.text || e.replyText || "(no text)"}
                </Text>
              </View>
            );
          }}
        </Each>
      </Scroll>
    );
  };

  return (
    <View class="flex-1" style={{ backgroundColor: colors().background }} testID="feed-page">
      <View
        class="h-[52px] justify-center border-b px-4"
        style={{ backgroundColor: colors().surface, borderColor: colors().border }}
      >
        <Text class="text-[15px] font-semibold" style={{ color: colors().text }}>
          {topViewLabel(props.topView())}
        </Text>
      </View>
      {body()}
    </View>
  );
}
