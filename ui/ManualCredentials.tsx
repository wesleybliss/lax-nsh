import { signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";

export function ManualCredentials(props: {
  open: () => boolean;
  reason: () => string;
  onSubmit: (url: string, token: string, cookie: string) => void;
  onDismiss: () => void;
}) {
  const url = signal("https://");
  const token = signal("");
  const cookie = signal("");

  const valid = () =>
    token().trim().startsWith("xoxc-") &&
    cookie().trim().startsWith("xoxd-") &&
    url().includes("slack.com");

  const submit = () => {
    if (!valid()) return;
    props.onSubmit(url().trim(), token().trim(), cookie().trim());
  };

  return (
    <Dialog
      open={props.open()}
      testID="manual-credentials"
      accessibilityLabel="Sign in"
      closeOnEscape
      closeOnBackdropPress
      onOpenChange={({ open }) => {
        if (!open) props.onDismiss();
      }}
      backdropClass="bg-black/40"
      class="w-[440px] rounded-xl bg-white p-5 shadow-xl"
    >
      <Text class="text-lg font-bold text-[#1D1C1D]">Sign in</Text>
      <Text class="mt-2 text-[14px] text-[#616061]">{props.reason()}</Text>
      <Text class="mt-2 text-[13px] text-[#616061]">
        Paste a workspace URL, xoxc- token, and d cookie (xoxd-). Tokens stay in memory /
        your keyring and are never logged.
      </Text>
      <View class="mt-3 gap-3">
        <View class="gap-1">
          <Text class="text-[12px] font-semibold text-[#616061]">Workspace URL</Text>
          <Input
            value={url()}
            onChange={({ value }) => url.set(value)}
            placeholder="https://your-workspace.slack.com"
            class="rounded-md border border-[#DDDBD9] px-3 py-2 text-[14px]"
            testID="cred-url"
          />
        </View>
        <View class="gap-1">
          <Text class="text-[12px] font-semibold text-[#616061]">Token (xoxc-…)</Text>
          <Input
            value={token()}
            onChange={({ value }) => token.set(value)}
            placeholder="xoxc-…"
            class="rounded-md border border-[#DDDBD9] px-3 py-2 text-[14px]"
            testID="cred-token"
          />
        </View>
        <View class="gap-1">
          <Text class="text-[12px] font-semibold text-[#616061]">Cookie d (xoxd-…)</Text>
          <Input
            value={cookie()}
            onChange={({ value }) => cookie.set(value)}
            onSubmit={submit}
            placeholder="xoxd-…"
            class="rounded-md border border-[#DDDBD9] px-3 py-2 text-[14px]"
            testID="cred-cookie"
          />
        </View>
      </View>
      <View class="mt-4 flex-row justify-end gap-2">
        <View
          role="button"
          onPress={props.onDismiss}
          class="rounded-md px-3 py-2 hover:bg-black/5"
          testID="cred-cancel"
        >
          <Text class="text-[14px] text-[#1D1C1D]">Cancel</Text>
        </View>
        <View
          role="button"
          onPress={submit}
          class={
            valid()
              ? "rounded-md bg-[#007A5A] px-3 py-2 active:opacity-80"
              : "rounded-md bg-[#007A5A]/50 px-3 py-2"
          }
          testID="cred-connect"
        >
          <Text class="text-[14px] font-semibold text-white">Connect</Text>
        </View>
      </View>
    </Dialog>
  );
}
