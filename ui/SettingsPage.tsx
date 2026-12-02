import { Scroll, Text, View } from "nsh";
import { Select } from "nsh/base";
import {
  CHAT_MAX,
  CHAT_MIN,
  INTERFACE_MAX,
  INTERFACE_MIN,
  ROW_MAX,
  ROW_MIN,
  type Appearance,
  type Settings,
} from "../settings";
import { loadSystemFonts, systemFonts } from "./fonts";
import {
  appearanceLabel,
  loadThemes,
  resetThemeCatalog,
  resolveThemeDef,
  themeList,
  type ThemeColors,
  type ThemeDef,
} from "./theme";

const APPEARANCES: Appearance[] = ["system", "light", "dark"];
const ROW_PRESETS: { value: number; label: string }[] = [
  { value: 28, label: "Compact" },
  { value: 40, label: "Comfortable" },
  { value: 52, label: "Cozy" },
];

export function SettingsPage(props: {
  settings: () => Settings;
  dark: () => boolean;
  colors: () => ThemeColors;
  onChange: (s: Settings) => void;
  onClose: () => void;
}) {
  const colors = props.colors;
  const s = props.settings;
  const themes = themeList();

  const patch = (partial: Partial<Settings>) => props.onChange({ ...s(), ...partial });
  const refreshThemes = () => {
    resetThemeCatalog();
    void loadThemes();
  };

  void loadSystemFonts();

  return (
    <View class="flex-1" style={{ backgroundColor: colors().background }} testID="settings">
      <View
        class="h-[52px] flex-row items-center border-b px-6"
        style={{ borderColor: colors().border }}
      >
        <Text class="flex-1 text-lg font-bold leading-6" style={{ color: colors().text }}>
          Settings
        </Text>
        <View
          role="button"
          onPress={props.onClose}
          class="size-8 items-center justify-center rounded-md hover:bg-black/5"
          accessibilityLabel="Close settings"
          testID="settings-close"
        >
          <Text style={{ color: colors().muted }}>✕</Text>
        </View>
      </View>
      <Scroll class="flex-1" contentClass="gap-6 px-8 py-6">
          <Text class="text-[13px] font-semibold uppercase leading-4" style={{ color: colors().muted }}>
            Appearance
          </Text>
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="w-[100px] text-[14px] leading-5" style={{ color: colors().muted }}>
              Mode
            </Text>
            <Each of={APPEARANCES} key={(a) => a}>
              {(a) => {
                const selected = () => s().appearance === a();
                return (
                  <View
                    role="button"
                    onPress={() => patch({ appearance: a() })}
                    class="rounded-md border px-3 py-1.5"
                    style={{
                      borderColor: selected() ? colors().accent : colors().border,
                      backgroundColor: selected() ? colors().hover : undefined,
                    }}
                    testID={`appearance-${a()}`}
                  >
                    <Text
                      class="text-[13px] leading-4"
                      style={{
                        color: colors().text,
                        fontWeight: selected() ? "600" : "400",
                      }}
                    >
                      {appearanceLabel(a())}
                    </Text>
                  </View>
                );
              }}
            </Each>
            {s().appearance === "system" ? (
              <Text class="text-[13px] leading-4" style={{ color: colors().muted }}>
                {props.dark() ? "Your desktop is dark" : "Your desktop is light"}
              </Text>
            ) : null}
          </View>

          <View class="flex-row flex-wrap gap-3">
            <Text class="w-[100px] pt-3 text-[14px] leading-5" style={{ color: colors().muted }}>
              Theme
            </Text>
            <View class="flex-1 flex-row flex-wrap gap-3">
              <View
                role="button"
                onPress={refreshThemes}
                class="w-[136px] items-center justify-center gap-1.5 rounded-xl border p-3"
                style={{
                  borderColor: colors().border,
                  backgroundColor: colors().rail,
                }}
                testID="theme-refresh"
                tooltip="Re-read themes/ and custom/themes/"
              >
                <Text class="text-[18px]" style={{ color: colors().muted }}>
                  ↻
                </Text>
                <Text class="text-[12px] leading-4" style={{ color: colors().muted }}>
                  Refresh themes
                </Text>
              </View>
              <Each of={themes} key={(t) => t.id}>
                {(t) => (
                  <ThemeCard
                    def={t()}
                    selected={(s().theme || "lax") === t().id}
                    dark={props.dark()}
                    colors={colors}
                    onSelect={() => patch({ theme: t().id })}
                  />
                )}
              </Each>
            </View>
          </View>

          <Text class="text-[13px] font-semibold uppercase leading-4" style={{ color: colors().muted }}>
            Typography
          </Text>
          <FontPicker
            label="UI font"
            value={s().uiFont}
            defaultLabel="System default"
            colors={colors}
            testID="font-ui"
            onChange={(v) => patch({ uiFont: v })}
          />
          <FontPicker
            label="Chat font"
            value={s().chatFont}
            defaultLabel="Same as interface"
            colors={colors}
            testID="font-chat"
            onChange={(v) => patch({ chatFont: v })}
          />
          <SliderRow
            label="Interface size"
            value={s().interfaceSize}
            min={INTERFACE_MIN}
            max={INTERFACE_MAX}
            colors={colors}
            onChange={(v) => patch({ interfaceSize: v })}
          />
          <SliderRow
            label="Chat size"
            value={s().chatSize}
            min={CHAT_MIN}
            max={CHAT_MAX}
            colors={colors}
            onChange={(v) => patch({ chatSize: v })}
          />
          <SliderRow
            label="Sidebar row"
            value={s().sidebarRow}
            min={ROW_MIN}
            max={ROW_MAX}
            colors={colors}
            onChange={(v) => patch({ sidebarRow: v })}
          />
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="w-[100px] text-[14px] leading-5" style={{ color: colors().muted }}>
              Spacing
            </Text>
            <Each of={ROW_PRESETS} key={(p) => String(p.value)}>
              {(p) => {
                const selected = () => s().sidebarRow === p().value;
                return (
                  <View
                    role="button"
                    onPress={() => patch({ sidebarRow: p().value })}
                    class="rounded-md border px-3 py-1.5"
                    style={{
                      borderColor: selected() ? colors().accent : colors().border,
                      backgroundColor: selected() ? colors().hover : undefined,
                    }}
                  >
                    <Text class="text-[13px] leading-4" style={{ color: colors().text }}>
                      {p().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          <View
            class="mt-4 rounded-xl border p-4"
            style={{ borderColor: colors().border, backgroundColor: colors().surface }}
          >
            <Text class="text-[13px] font-semibold leading-4" style={{ color: colors().muted }}>
              Preview
            </Text>
            <Text
              class="mt-2 leading-5"
              style={{
                color: colors().text,
                fontSize: s().chatSize,
                fontFamily: s().chatFont || s().uiFont || undefined,
              }}
            >
              {`The quick brown fox jumps over the lazy dog — hello from ${
                themes.find((t) => t.id === (s().theme || "lax"))?.name ?? "Lax"
              }.`}
            </Text>
          </View>
      </Scroll>
    </View>
  );
}

function ThemeCard(props: {
  def: ThemeDef;
  selected: boolean;
  dark: boolean;
  colors: () => ThemeColors;
  onSelect: () => void;
}) {
  // Zig themeCard: resolve this theme in the current mode and show its own
  // background + accent / secondary / link / rail dots — not the live app palette.
  const resolved = resolveThemeDef(props.def, props.dark);
  const dots = [resolved.accent, resolved.secondary, resolved.primary, resolved.rail];
  return (
    <View
      role="button"
      onPress={props.onSelect}
      class="w-[136px] rounded-xl border p-3"
      style={{
        borderColor: props.selected ? resolved.accent : props.colors().border,
        borderWidth: props.selected ? 2 : 1,
        backgroundColor: resolved.background,
      }}
      testID={`theme-${props.def.id}`}
    >
      <Text class="text-[14px] font-semibold leading-5" style={{ color: resolved.text }}>
        {props.def.name}
      </Text>
      <View class="mt-2.5 flex-row gap-1.5">
        <Each of={dots} key={(_, i) => String(i)}>
          {(c) => (
            <View
              class="size-5 rounded-full border"
              style={{
                backgroundColor: c(),
                borderColor: resolved.border,
              }}
            />
          )}
        </Each>
      </View>
    </View>
  );
}

function FontPicker(props: {
  label: string;
  value: string;
  defaultLabel: string;
  colors: () => ThemeColors;
  testID: string;
  onChange: (v: string) => void;
}) {
  const colors = props.colors;
  const items = () => {
    const names = systemFonts();
    const out: { value: string; title: string }[] = [
      { value: "", title: props.defaultLabel },
    ];
    const current = props.value.trim();
    if (
      current &&
      !names.some((n) => n.toLowerCase() === current.toLowerCase())
    ) {
      out.push({ value: current, title: current });
    }
    for (const name of names) out.push({ value: name, title: name });
    return out;
  };
  const display = () => (props.value.trim() ? props.value : props.defaultLabel);

  return (
    <View class="flex-row flex-wrap items-center gap-2">
      <Text class="w-[100px] text-[14px] leading-5" style={{ color: colors().muted }}>
        {props.label}
      </Text>
      <Select
        items={items()}
        value={props.value || ""}
        searchable
        searchPlaceholder="Search fonts…"
        searchAccessibilityLabel={`Search ${props.label}`}
        accessibilityLabel={props.label}
        cleanable={!!props.value}
        placement="bottom"
        align="start"
        testID={props.testID}
        popupClass="min-w-[280px] max-h-[320px] rounded-lg border shadow-lg"
        popupStyle={{
          borderColor: colors().border,
          backgroundColor: colors().surface,
        }}
        listClass="py-1"
        searchClass="mx-2 mt-2 mb-1 rounded-md border px-2 py-1.5 text-[13px]"
        searchStyle={{
          borderColor: colors().border,
          color: colors().text,
          backgroundColor: colors().background,
        }}
        itemClass="px-3 py-2 hover:bg-black/5 focus:bg-black/5 selected:bg-black/10"
        itemStyle={{ color: colors().text, fontSize: 14, lineHeight: 20 }}
        empty={
          <View class="px-3 py-4">
            <Text class="text-[13px] leading-4" style={{ color: colors().muted }}>
              No fonts match
            </Text>
          </View>
        }
        trigger={
          <View
            class="min-w-[280px] flex-row items-center gap-2 rounded-md border px-3 py-2"
            style={{
              borderColor: colors().border,
              backgroundColor: colors().surface,
            }}
          >
            <Text
              class="flex-1 text-[14px] leading-5"
              style={{
                color: colors().text,
                fontFamily: props.value || undefined,
                numberOfLines: 1,
              }}
            >
              {display()}
            </Text>
            <Text class="text-[12px]" style={{ color: colors().muted }}>
              ▾
            </Text>
          </View>
        }
        renderItem={(entry) => (
          <Text
            class="text-[14px] leading-5"
            style={{
              color: colors().text,
              fontFamily: entry.value || undefined,
              numberOfLines: 1,
            }}
          >
            {entry.title}
          </Text>
        )}
        onChange={({ value }) => props.onChange(value ?? "")}
      />
    </View>
  );
}

function SliderRow(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  colors: () => ThemeColors;
  onChange: (v: number) => void;
}) {
  const colors = props.colors;
  const step = Math.max(1, Math.round((props.max - props.min) / 20));
  return (
    <View class="flex-row flex-wrap items-center gap-3">
      <Text class="w-[100px] text-[14px] leading-5" style={{ color: colors().muted }}>
        {props.label}
      </Text>
      <View
        role="button"
        onPress={() => props.onChange(Math.max(props.min, props.value - step))}
        class="rounded-md border px-2 py-1"
        style={{ borderColor: colors().border }}
      >
        <Text style={{ color: colors().text }}>−</Text>
      </View>
      <Text class="min-w-[48px] py-0.5 text-center text-[14px] leading-6" style={{ color: colors().text }}>
        {String(props.value)}
      </Text>
      <View
        role="button"
        onPress={() => props.onChange(Math.min(props.max, props.value + step))}
        class="rounded-md border px-2 py-1"
        style={{ borderColor: colors().border }}
      >
        <Text style={{ color: colors().text }}>+</Text>
      </View>
    </View>
  );
}
