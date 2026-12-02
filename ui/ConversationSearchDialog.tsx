import { Scroll, signal, Text, View } from "nsh"
import { Dialog, Input } from "nsh/base"
import { channelTitle, formatClock, type Channel, type SearchResults, type User } from "../models"
import type { ThemeColors } from "./theme"

/** Slack's `in:` filter naming this conversation (a DM is named by its person). */
export function scopedQuery(channel: Channel, text: string): string {
    const scope = channel.userId ? `in:<@${channel.userId}>` : `in:<#${channel.id}>`
    return `${scope} ${text}`
}

/** Searches one conversation with Slack's own syntax (Zig search dialog). */
export function ConversationSearchDialog(props: {
    channel: () => Channel | null
    results: () => SearchResults | null
    users: () => Record<string, User>
    colors: () => ThemeColors
    onSearch: (channel: Channel, query: string) => void
    onOpenResult: (channelId: string, ts: string) => void
    onClose: () => void
}) {
    const colors = props.colors
    const text = signal("")
    /** The query last sent, as Slack gets it: results are matched to it. */
    const asked = signal("")

    const submit = () => {
        const ch = props.channel()
        const q = text().trim()
        if (!ch || !q) return
        const scoped = scopedQuery(ch, q)
        asked.set(scoped)
        props.onSearch(ch, scoped)
    }

    const close = () => {
        text.set("")
        asked.set("")
        props.onClose()
    }

    const answer = () => {
        const r = props.results()
        return r && r.channel === props.channel()?.id && r.query === asked() ? r : null
    }

    const body = () => {
        if (!asked()) return null
        const r = answer()
        if (!r) {
            return (
                <Text class="mt-3 text-[13px]" style={{ color: colors().muted }}>
                    Searching…
                </Text>
            )
        }
        if (r.entries.length === 0) {
            return (
                <Text class="mt-3 text-[13px]" style={{ color: colors().muted }}>
                    Nothing found
                </Text>
            )
        }
        return (
            <Scroll class="mt-3 max-h-[360px]" contentClass="gap-2" testID="search-results">
                <Each of={r.entries} key={(e) => `${e.channel}:${e.ts}`}>
                    {(entry) => {
                        const e = entry()
                        return (
                            <View
                                role="button"
                                onPress={() => {
                                    props.onOpenResult(e.channel, e.ts)
                                    close()
                                }}
                                class="rounded-lg px-3 py-2"
                                style={{ backgroundColor: colors().rail }}
                            >
                                <View class="flex-row items-baseline gap-2">
                                    <Text
                                        class="text-[13px] font-semibold"
                                        style={{ color: colors().text }}
                                    >
                                        {props.users()[e.user]?.name ?? e.user}
                                    </Text>
                                    <Text class="text-[12px]" style={{ color: colors().muted }}>
                                        {formatClock(e.ts, "")}
                                    </Text>
                                </View>
                                <Text
                                    class="mt-0.5 text-[14px]"
                                    style={{ color: colors().text, numberOfLines: 4 }}
                                >
                                    {e.text || "(no text)"}
                                </Text>
                            </View>
                        )
                    }}
                </Each>
            </Scroll>
        )
    }

    return (
        <Dialog
            open={props.channel() != null}
            closeOnEscape
            closeOnBackdropPress
            onOpenChange={({ open }) => {
                if (!open) close()
            }}
            backdropClass="bg-black/40"
            class="w-[520px] rounded-xl p-5 shadow-xl"
            style={{ backgroundColor: colors().surface }}
            testID="conversation-search"
        >
            <Text class="text-lg font-bold" style={{ color: colors().text }}>
                {`Search ${channelTitle(props.channel(), props.users())}`}
            </Text>
            <View class="mt-3 flex-row items-center gap-2">
                <Input
                    autoFocus
                    value={text()}
                    onChange={({ value }) => text.set(value)}
                    onSubmit={submit}
                    placeholder="Search messages"
                    class="flex-1 rounded-md border px-3 py-2 text-[14px]"
                    style={{ borderColor: colors().border, color: colors().text }}
                    testID="search-input"
                />
                <View
                    role="button"
                    onPress={submit}
                    class="rounded-md px-3 py-2"
                    style={{ backgroundColor: colors().accent }}
                    testID="search-go"
                >
                    <Text class="font-semibold text-white">Search</Text>
                </View>
            </View>
            {body()}
        </Dialog>
    )
}
