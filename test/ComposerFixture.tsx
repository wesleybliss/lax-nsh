import { mount, signal, View } from "nsh"
import { Composer } from "../ui/Composer"
import { defaultSettings } from "../settings"
import { resolveColors } from "../ui/theme"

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
            />
        </View>
    )
}

mount(Fixture)
