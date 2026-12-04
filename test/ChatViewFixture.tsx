import { mount, signal, Text, View } from "nsh"
import { ChatView } from "../ui/ChatView"
import { ThreadPanel } from "../ui/ThreadPanel"
import { defaultSettings } from "../settings"
import { resolveColors } from "../ui/theme"
import { emptyChannel, emptyMessage, type Message, type Thread, type User } from "../models"

const COUNT = 60

const tsOf = (n: number) => `1700000${String(n).padStart(3, "0")}.000100`

const person = (id: string, name: string): User => ({
    id,
    name,
    isBot: false,
    image: "",
    online: true,
    statusEmoji: "",
    statusText: "",
})

const USERS: Record<string, User> = {
    U1: person("U1", "alice"),
    U2: person("U2", "bob"),
}

const makeMessage = (n: number): Message =>
    emptyMessage({ ts: tsOf(n), user: n % 2 ? "U1" : "U2", text: `body-${n}` })

const actions = {
    selfId: () => "U1",
    teamUrl: () => "https://example.slack.com",
    channels: () => [],
    recentEmoji: () => [],
    onOpenThread: () => undefined,
    onReact: () => undefined,
    onEdit: () => undefined,
    onDelete: () => undefined,
    onSave: () => undefined,
    onMarkUnread: () => undefined,
    onCopyLink: () => undefined,
    onForward: () => undefined,
}

function Button(props: { id: string; label: string; onPress: () => void }) {
    return (
        <View role="button" testID={props.id} onPress={props.onPress} class="px-2 py-1">
            <Text>{props.label}</Text>
        </View>
    )
}

function Fixture() {
    const colors = () => resolveColors(defaultSettings())
    const channel = signal(
        emptyChannel({
            id: "C1",
            name: "general",
            kind: "channel",
            historyLoaded: true,
            messages: Array.from({ length: COUNT }, (_, i) => makeMessage(i + 1)),
        }),
    )
    const thread = signal<Thread>({
        channel: "C1",
        ts: tsOf(1),
        loaded: true,
        messages: [1, 2, 3].map((n) => makeMessage(n + 100)),
    })

    const replaceLast = (patch: Partial<Message>) => {
        const ch = channel()
        const last = ch.messages[ch.messages.length - 1]!
        channel.set({ ...ch, messages: [...ch.messages.slice(0, -1), { ...last, ...patch }] })
    }
    const append = () => {
        const ch = channel()
        channel.set({ ...ch, messages: [...ch.messages, makeMessage(ch.messages.length + 1)] })
    }
    const editThread = () => {
        const t = thread()
        const first = t.messages[0]!
        thread.set({ ...t, messages: [{ ...first, text: "thread-edited" }, ...t.messages.slice(1)] })
    }

    return (
        <View class="flex-1">
            <View class="flex-row">
                <Button id="append" label="append" onPress={append} />
                <Button id="bump" label="bump" onPress={() => replaceLast({ replyCount: 3 })} />
                <Button id="edit" label="edit" onPress={() => replaceLast({ text: "edited-in-place" })} />
                <Button id="edit-thread" label="edit-thread" onPress={editThread} />
            </View>
            <View class="flex-1 flex-row">
                <ChatView
                    channel={() => channel()}
                    users={() => USERS}
                    typing={() => []}
                    channels={() => [channel()]}
                    teamName={() => "Team"}
                    connectionLabel={() => ""}
                    chatSize={() => 15}
                    chatFont={() => ""}
                    draft={() => ""}
                    onDraftChange={() => undefined}
                    onSend={() => undefined}
                    onLoadOlder={() => undefined}
                    colors={colors}
                    actions={actions}
                />
                <ThreadPanel
                    thread={() => thread()}
                    users={() => USERS}
                    channels={() => [channel()]}
                    chatSize={() => 15}
                    chatFont={() => ""}
                    colors={colors}
                    actions={actions}
                    onClose={() => undefined}
                    onSend={() => undefined}
                />
            </View>
        </View>
    )
}

mount(Fixture)
