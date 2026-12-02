import { Text, View } from "nsh";
import type { Typing, User } from "../models";
import type { ThemeColors } from "./theme";

/** Own component so typing churn only re-runs this label, not the whole chat. */
export function TypingIndicator(props: {
  typing: () => Typing[];
  users: () => Record<string, User>;
  colors: () => ThemeColors;
}) {
  const label = () => {
    const names = props.typing().map((t) => props.users()[t.user]?.name ?? t.user);
    if (names.length === 0) return "";
    if (names.length === 1) return `${names[0]} is typing…`;
    if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
    return "Several people are typing…";
  };

  return (
    <View class="h-6 justify-center px-5">
      <Text class="text-[12px]" style={{ color: props.colors().muted }}>
        {label()}
      </Text>
    </View>
  );
}
