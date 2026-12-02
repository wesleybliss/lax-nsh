import { mount, View } from "nsh"
import { MrkdwnText } from "../slack/mrkdwn"

const LONG = "Hey guys! Ahead of our sync tomorrow, here's a loose agenda. As always, action items and a very long sentence that must wrap instead of running off the edge of the window."

function Fixture() {
    return (
        <View class="w-[300px] p-2" testID="box">
            <MrkdwnText
                text={`*Bold heading*\n• ${LONG}\n• see <https://example.com|a link> now`}
            />
        </View>
    )
}

mount(Fixture)
