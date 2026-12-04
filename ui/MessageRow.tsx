import { Clipboard, Text, View } from "nsh";
import { Avatar, Input } from "nsh/base";
import {
  formatClock,
  permalink,
  type Channel,
  type Message,
  type User,
} from "../models";
import { emojiForReaction, emojiNameForGlyph } from "../slack/emoji";
import { MrkdwnText } from "../slack/mrkdwn";
import { Attachments } from "./Attachments";
import { MessageToolbar } from "./MessageToolbar";
import type { MessageEdit } from "./messageEdit";
import type { ThemeColors } from "./theme";

export type MessageRowActions = {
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
  onReplyInPlace?: (ts: string) => void;
  downloadFile?: (url: string) => Promise<Uint8Array>;
  onFileSaved?: (path: string) => void;
};

function whoReactedLabel(
  users: string[],
  byId: Record<string, User>,
  selfId: string,
): string {
  if (users.length === 0) return "";
  const names = users.map((id) =>
    id === selfId ? "you" : byId[id]?.name || id,
  );
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

export function MessageRow(props: {
  message: () => Message;
  grouped: () => boolean;
  users: () => Record<string, User>;
  channels: () => Channel[];
  colors: () => ThemeColors;
  chatSize: () => number;
  chatFont: () => string;
  actions: MessageRowActions;
  edit: MessageEdit;
  channelId: () => string;
  channelKind: () => Channel["kind"] | undefined;
  inThread?: boolean;
  resolveChannel: (id: string) => string | null;
  showReplyCount?: boolean;
}) {
  // Rows are recycled and `message()` changes under us: read the accessors
  // inside JSX/handlers, never snapshot them in the body.
  const colors = props.colors;
  const m = props.message;
  const author = () =>
    m().botName ?? (m().user ? props.users()[m().user!]?.name : null) ?? m().user ?? "system";
  const mine = () => !!m().user && m().user === props.actions.selfId();
  const mineReact = (name: string) => m().reactions.some((r) => r.name === name && r.mine);
  const editing = () => props.edit.ts() === m().ts;

  return (
    <View
      class="group relative flex-row gap-3 px-1 py-0.5 hover:bg-black/5"
      style={{ paddingTop: props.grouped() ? 2 : 12 }}
      testID={`msg-${m().ts}`}
    >
      {props.grouped() ? (
        <View class="w-9" />
      ) : (
        <Avatar
          name={author()}
          src={(m().user ? props.users()[m().user!]?.image : undefined) || undefined}
          fallbackDelay={150}
          class="mt-0.5 size-9"
          imageClass="rounded-lg"
          fallbackClass="items-center justify-center rounded-lg text-sm font-semibold text-white"
          fallbackStyle={{ backgroundColor: colors().accent }}
        />
      )}
      <View class="min-w-0 flex-1 gap-0.5 pr-10">
        {!props.grouped() ? (
          <View class="flex-row items-baseline gap-2">
            <Text class="text-[14px] font-semibold" style={{ color: colors().text }}>
              {author()}
            </Text>
            <Text class="text-[12px]" style={{ color: colors().muted }}>
              {formatClock(m().ts)}
            </Text>
          </View>
        ) : null}
        {editing() ? (
          <View class="gap-2">
            <Input
              value={props.edit.text()}
              onChange={({ value }) => props.edit.change(value)}
              multiline
              class="rounded-md border px-2 py-1.5 text-[15px]"
              style={{
                borderColor: colors().border,
                color: colors().text,
                fontSize: props.chatSize(),
                fontFamily: props.chatFont() || undefined,
              }}
            />
            <View class="flex-row gap-3">
              <View
                role="button"
                onPress={() => {
                  const text = props.edit.text().trim();
                  if (!text) return;
                  props.actions.onEdit(m().ts, text);
                  props.edit.end();
                }}
              >
                <Text class="text-[13px] font-semibold" style={{ color: colors().accent }}>
                  Save
                </Text>
              </View>
              <View role="button" onPress={props.edit.end}>
                <Text class="text-[13px]" style={{ color: colors().muted }}>
                  Cancel
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <MrkdwnText
            text={m().text}
            class="select-text"
            color={colors().text}
            accent={colors().accent}
            muted={colors().muted}
            codeBg={colors().rail}
            fontSize={props.chatSize()}
            fontFamily={props.chatFont()}
            resolveUser={(id) => props.users()[id]?.name}
            resolveChannel={props.resolveChannel}
          />
        )}
        <Attachments
          files={m().files}
          colors={colors}
          download={props.actions.downloadFile}
          onSaved={props.actions.onFileSaved}
        />
        {m().reactions.length > 0 ? (
          <View class="mt-1 flex-row flex-wrap gap-1.5">
            <Each of={m().reactions} key={(r) => r.name}>
              {(r) => {
                const tip = () =>
                  whoReactedLabel(r().users, props.users(), props.actions.selfId());
                return (
                  <View
                    role="button"
                    tooltip={
                      tip()
                        ? `${tip()} reacted with :${r().name}:`
                        : `:${r().name}:`
                    }
                    onPress={() => props.actions.onReact(m().ts, r().name, !r().mine)}
                    class="flex-row items-center gap-1 rounded-lg border px-2 py-0.5"
                    style={{
                      backgroundColor: r().mine
                        ? colors().secondary
                        : colors().rail,
                      borderColor: r().mine ? colors().accent : "transparent",
                    }}
                  >
                    <Text class="text-[12px]">
                      {emojiForReaction(r().name) ?? `:${r().name}:`}
                    </Text>
                    <Text class="text-[12px]" style={{ color: colors().text }}>
                      {String(r().count)}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        ) : null}
        {props.showReplyCount !== false && m().replyCount > 0 && !props.inThread ? (
          <View
            role="button"
            onPress={() => props.actions.onOpenThread(m().ts)}
            class="mt-2 flex-row items-center gap-1.5 self-start rounded-md px-2 py-1 hover:bg-black/5"
            testID={`thread-replies-${m().ts}`}
          >
            <Text class="text-[14px] font-semibold leading-5" style={{ color: colors().accent }}>
              {`${m().replyCount} ${m().replyCount === 1 ? "reply" : "replies"}`}
            </Text>
            <Text class="text-[14px] leading-5" style={{ color: colors().muted }}>
              View thread ›
            </Text>
          </View>
        ) : null}
      </View>
      {/* Remount per message so popover state can't leak into a recycled cell. */}
      <Each of={[m().ts]}>
        {() => (
          <MessageToolbar
            colors={colors}
            visible={() => false}
            actions={{
              get mine() {
                return mine();
              },
              inThread: props.inThread,
              get isDm() {
                return props.channelKind() === "im";
              },
              get previewText() {
                return m().text;
              },
              recentEmoji: props.actions.recentEmoji,
              channels: props.actions.channels,
              users: props.users,
              selfId: props.actions.selfId,
              onReact: (name) => {
                const short = emojiNameForGlyph(name) ?? name;
                props.actions.onReact(m().ts, short, !mineReact(short));
              },
              onReply: () => props.actions.onOpenThread(m().ts),
              onReplyInPlace: props.actions.onReplyInPlace
                ? () => props.actions.onReplyInPlace!(m().ts)
                : undefined,
              onForward: (dest) => props.actions.onForward(m().ts, dest),
              onEdit: () => props.edit.start(m().ts, m().text),
              onDelete: () => props.actions.onDelete(m().ts),
              onSave: () => props.actions.onSave(m().ts),
              onMarkUnread: () => props.actions.onMarkUnread(m().ts),
              onCopyLink: () => {
                const link = permalink(props.actions.teamUrl(), props.channelId(), m().ts);
                void Clipboard.writeText(link);
                props.actions.onCopyLink(m().ts);
              },
              onCopyText: () => {
                void Clipboard.writeText(m().text);
              },
            }}
          />
        )}
      </Each>
    </View>
  );
}
