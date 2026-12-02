import { Text, View } from "nsh"
import { Dialog } from "nsh/base"
import type { Channel, ConversationDetails, User } from "../models"
import type { ThemeColors } from "./theme"

const MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
]

function createdLabel(created: number, creator: string): string {
    const d = new Date(created * 1000)
    const date = `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
    return creator ? `${date} by ${creator}` : date
}

function DetailRow(props: { label: string; value: string; colors: () => ThemeColors }) {
    if (!props.value) return null
    return (
        <View class="mt-3 gap-0.5">
            <Text class="text-[12px] font-semibold" style={{ color: props.colors().muted }}>
                {props.label}
            </Text>
            <Text class="text-[14px]" style={{ color: props.colors().text }}>
                {props.value}
            </Text>
        </View>
    )
}

/** What Slack says about a conversation: topic, description, size, creator (Zig details dialog). */
export function ConversationDetailsDialog(props: {
    channel: () => Channel | null
    details: () => ConversationDetails | null
    users: () => Record<string, User>
    colors: () => ThemeColors
    onCopyId: (id: string) => void
    onClose: () => void
}) {
    const colors = props.colors
    const ch = () => props.channel()
    const isDm = () => ch()?.kind === "im"
    const title = () => {
        const c = ch()
        if (!c) return ""
        if (c.kind === "im") return props.users()[c.userId ?? ""]?.name ?? c.name
        return c.kind === "mpim" ? c.name : `#${c.name}`
    }
    // Only what Slack answered for this conversation, not an earlier one
    const loaded = () => {
        const d = props.details()
        return d && d.channel === ch()?.id ? d : null
    }
    const peerStatus = () => props.users()[ch()?.userId ?? ""]?.statusText ?? ""
    const creatorName = (d: ConversationDetails) =>
        d.creator ? (props.users()[d.creator]?.name ?? "") : ""

    return (
        <Dialog
            open={ch() != null}
            closeOnEscape
            closeOnBackdropPress
            onOpenChange={({ open }) => {
                if (!open) props.onClose()
            }}
            backdropClass="bg-black/40"
            class="w-[460px] rounded-xl p-5 shadow-xl"
            style={{ backgroundColor: colors().surface }}
            testID="conversation-details"
        >
            <Text class="text-lg font-bold" style={{ color: colors().text }}>
                {title()}
            </Text>
            <View class="mt-3 flex-row items-center gap-2">
                <View class="flex-1 gap-0.5">
                    <Text class="text-[12px] font-semibold" style={{ color: colors().muted }}>
                        ID
                    </Text>
                    <Text class="text-[14px]" style={{ color: colors().text }}>
                        {ch()?.id ?? ""}
                    </Text>
                </View>
                <View
                    role="button"
                    onPress={() => {
                        const c = ch()
                        if (c) props.onCopyId(c.id)
                    }}
                    class="rounded-md border px-3 py-1"
                    style={{ borderColor: colors().border }}
                    testID="details-copy-id"
                >
                    <Text class="text-[13px]" style={{ color: colors().text }}>
                        Copy
                    </Text>
                </View>
            </View>
            {(() => {
                const d = loaded()
                if (!d) {
                    return (
                        <Text class="mt-3 text-[13px]" style={{ color: colors().muted }}>
                            Loading…
                        </Text>
                    )
                }
                if (isDm()) {
                    return (
                        <>
                            <DetailRow label="Title" value={d.topic} colors={colors} />
                            <DetailRow
                                label="Status"
                                value={peerStatus() || d.status}
                                colors={colors}
                            />
                            <DetailRow label="Time zone" value={d.timezone} colors={colors} />
                        </>
                    )
                }
                return (
                    <>
                        <DetailRow label="Topic" value={d.topic} colors={colors} />
                        <DetailRow label="Description" value={d.purpose} colors={colors} />
                        <DetailRow
                            label="Members"
                            value={d.members > 0 ? String(d.members) : ""}
                            colors={colors}
                        />
                        <DetailRow
                            label="Created"
                            value={d.created > 0 ? createdLabel(d.created, creatorName(d)) : ""}
                            colors={colors}
                        />
                    </>
                )
            })()}
            <View class="mt-5 flex-row justify-end">
                <View role="button" onPress={props.onClose} class="rounded-md px-3 py-2">
                    <Text style={{ color: colors().text }}>Close</Text>
                </View>
            </View>
        </Dialog>
    )
}
