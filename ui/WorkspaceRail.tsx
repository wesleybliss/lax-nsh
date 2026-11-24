import { openUrl, Text, View } from "nsh";
import { Avatar, Menu, MenuItem, MenuSeparator } from "nsh/base";
import { Application } from "nsh/desktop";
import type { AppUpdateState } from "../appUpdater";
import type { Team, User } from "../models";
import type { ThemeColors } from "./theme";

export function WorkspaceRail(props: {
  teams: () => Team[];
  activeTeamId: () => string;
  self: () => User | null | undefined;
  selfAway: () => boolean;
  colors: () => ThemeColors;
  onSelect: (id: string) => void;
  onToggleAway: () => void;
  onToggleAppearance: () => void;
  onOpenSettings: () => void;
  onCheckUpdates: () => void;
  onApplyUpdate: () => void;
  appUpdate: () => AppUpdateState | null;
  dark: () => boolean;
}) {
  const colors = props.colors;
  const self = props.self;
  const name = () => {
    const n = self()?.name ?? "";
    return n.length === 0 ? "You" : n;
  };
  const activeTeam = () => props.teams().find((t) => t.id === props.activeTeamId()) ?? null;

  const openProfile = () => {
    const base = (activeTeam()?.url ?? "").replace(/\/+$/, "");
    const id = self()?.id ?? "";
    if (base && id) void openUrl(`${base}/team/${id}`);
  };
  const openAccount = () => {
    const base = (activeTeam()?.url ?? "").replace(/\/+$/, "");
    if (base) void openUrl(`${base}/account/settings`);
  };

  const up = () => props.appUpdate();
  const upWorking = () => {
    const p = up()?.phase;
    return p === "downloading" || p === "installing" || p === "restart";
  };
  const upTip = () => {
    const u = up();
    if (!u) return "";
    switch (u.phase) {
      case "available":
        return `Update to v${u.version}`;
      case "downloading":
        return "Downloading update…";
      case "installing":
        return "Installing update…";
      case "failed":
        return u.message ? `${u.message}. Click to try again` : "Update failed. Click to try again";
      case "restart":
        return "Restarting…";
    }
  };

  return (
    <View
      class="w-[68px] items-center justify-between py-3"
      style={{ backgroundColor: colors().rail }}
      testID="workspace-rail"
    >
      <View class="items-center gap-2.5">
        <Each of={props.teams()} key={(t) => t.id}>
          {(t) => {
            const selected = () => props.activeTeamId() === t().id;
            const initial = () => {
              const n = t().name;
              return n ? n.charAt(0).toUpperCase() : "?";
            };
            return (
              <View
                role="button"
                accessibilityLabel={t().name}
                tooltip={t().name}
                onPress={() => props.onSelect(t().id)}
                testID={`ws-${t().id}`}
                class="size-11 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: selected() ? colors().primary : colors().secondary,
                }}
              >
                <Text
                  class="text-lg font-semibold"
                  style={{ color: selected() ? colors().onPrimary : colors().text }}
                >
                  {initial()}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
      <View class="items-center gap-1">
        {up() ? (
          <View
            role="button"
            accessibilityLabel={upTip()}
            tooltip={upTip()}
            onPress={() => {
              if (!upWorking()) props.onApplyUpdate();
            }}
            testID="update-tile"
            class="size-[52px] items-center justify-center rounded-xl hover:bg-white/10"
          >
            <Text
              class="text-[22px] font-semibold leading-none"
              style={{
                color: up()?.phase === "failed" ? colors().danger : colors().accent,
              }}
            >
              {upWorking() ? "…" : "↻"}
            </Text>
          </View>
        ) : null}
        <Menu
          placement="right"
          align="end"
          offset={8}
          popupClass="min-w-[220px] rounded-lg border py-1 shadow-lg"
          popupStyle={{ borderColor: colors().border, backgroundColor: colors().surface }}
          trigger={
            <View
              role="button"
              accessibilityLabel={name()}
              tooltip={name()}
              class="size-[52px] items-center justify-center rounded-xl hover:bg-white/10"
              testID="account-menu"
            >
              <Avatar
                name={name()}
                src={self()?.image || undefined}
                class="size-10"
                imageClass="rounded-full"
                fallbackClass="items-center justify-center rounded-full text-base font-semibold text-white"
                fallbackStyle={{ backgroundColor: colors().accent }}
              />
            </View>
          }
        >
          <MenuItem disabled class="px-3 py-2">
            <View class="flex-row items-center gap-3">
              <Avatar
                name={name()}
                src={self()?.image || undefined}
                class="size-11"
                imageClass="rounded-lg"
                fallbackClass="items-center justify-center rounded-lg text-lg font-semibold text-white"
                fallbackStyle={{ backgroundColor: colors().accent }}
              />
              <View class="gap-0.5">
                <Text class="text-[15px] font-bold" style={{ color: colors().text }}>
                  {name()}
                </Text>
                <Text class="text-[13px]" style={{ color: colors().muted }}>
                  {props.selfAway() ? "Away" : "Active"}
                </Text>
              </View>
            </View>
          </MenuItem>
          <MenuItem
            class="px-3 py-2 hover:bg-black/5"
            onSelect={props.onToggleAway}
            accessibilityLabel={props.selfAway() ? "Set active" : "Set away"}
          >
            <Text style={{ color: colors().text }}>
              {props.selfAway() ? "Set yourself as active" : "Set yourself as away"}
            </Text>
          </MenuItem>
          <MenuSeparator class="my-1 h-px bg-black/10" />
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={openProfile}>
            <Text style={{ color: colors().text }}>Profile</Text>
          </MenuItem>
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={props.onToggleAppearance}>
            <Text style={{ color: colors().text }}>
              {props.dark() ? "Light mode" : "Dark mode"}
            </Text>
          </MenuItem>
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={props.onOpenSettings}>
            <Text style={{ color: colors().text }}>Settings</Text>
          </MenuItem>
          <MenuItem class="px-3 py-2 hover:bg-black/5" onSelect={openAccount}>
            <Text style={{ color: colors().text }}>Account settings  ↗</Text>
          </MenuItem>
          <MenuItem
            class="px-3 py-2 hover:bg-black/5"
            onSelect={props.onCheckUpdates}
            accessibilityLabel="Check for updates"
          >
            <Text style={{ color: colors().text }}>Check for updates</Text>
          </MenuItem>
          <MenuSeparator class="my-1 h-px bg-black/10" />
          <MenuItem
            class="px-3 py-2 hover:bg-black/5"
            onSelect={() => {
              try {
                Application.quit();
              } catch {
                /* web / embedded */
              }
            }}
          >
            <Text style={{ color: colors().text }}>Exit Lax</Text>
          </MenuItem>
        </Menu>
      </View>
    </View>
  );
}
