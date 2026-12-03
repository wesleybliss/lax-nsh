import { mount, signal, View } from "nsh"
import { Composer } from "../ui/Composer"
import { defaultSettings } from "../settings"
import { resolveColors } from "../ui/theme"
import type { Channel, User } from "../models"

const person = (id: string, name: string): User => ({
    id,
    name,
    isBot: false,
    image: "",
    online: true,
    statusEmoji: "",
    statusText: "",
})

const room = (id: string, name: string): Channel => ({
    id,
    name,
    kind: "channel",
    messages: [],
    unread: false,
    mentions: 0,
    latest: "",
    activity: "",
    hasOlder: false,
    historyLoaded: true,
    listed: true,
    dormant: false,
    section: "",
    place: "none",
    sectionRank: 0,
})

const USERS: Record<string, User> = {
    U1: person("U1", "alice"),
    U2: person("U2", "bob"),
}
const CHANNELS: Channel[] = [room("C1", "general"), room("C2", "alerts")]

function Fixture() {
    const value = signal("")
    const colors = () => resolveColors(defaultSettings())
    return (
        <View class="flex-1 justify-end p-3">
            <Composer
                value={() => value()}
                onChange={(v) => value.set(v)}
                onSend={() => undefined}
                onPickFiles={() => undefined}
                placeholder={() => "Message"}
                colors={colors}
                users={() => USERS}
                channels={() => CHANNELS}
            />
        </View>
    )
}

mount(Fixture)
