import { mount, signal, Text, View } from "nsh"
import { Sidebar } from "../ui/Sidebar"
import { defaultSettings } from "../settings"
import { resolveColors } from "../ui/theme"
import { emptyChannel, emptyNotify, type Channel } from "../models"

const initial: Channel[] = ["general", "random", "sales"].map((name, i) =>
    emptyChannel({ id: `C${i}`, name, kind: "channel" }),
)

function Fixture() {
    const channels = signal<Channel[]>(initial)
    const colors = () => resolveColors(defaultSettings())
    const noop = () => undefined
    // A live message marks #random unread with a mention, like the store does
    const mention = () =>
        channels.set(
            channels().map((c) => (c.id === "C1" ? { ...c, unread: true, mentions: 7 } : c)),
        )
    return (
        <View class="flex-1">
            <View role="button" testID="mention" onPress={mention}>
                <Text>mention</Text>
            </View>
            <Sidebar
                teamName={() => "Team"}
                channels={() => channels()}
                users={() => ({})}
                selfId={() => "U0"}
                selectedId={() => null}
                topView={() => "none"}
                feeds={() => ({})}
                sidebarMode={() => "all"}
                rowHeight={() => 32}
                colors={colors}
                onSelect={noop}
                onTopView={noop}
                actions={{
                    notify: () => emptyNotify,
                    onCopyName: noop,
                    onCopyLink: noop,
                    onOp: noop,
                    onInspect: noop,
                }}
            />
        </View>
    )
}

mount(Fixture)
