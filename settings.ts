import { readFile, writeFile } from "fs/promises";
import type { LaxPaths } from "./paths";

export type Appearance = "system" | "light" | "dark";

export type Settings = {
  appearance: Appearance;
  theme: string;
  uiFont: string;
  chatFont: string;
  interfaceSize: number;
  chatSize: number;
  sidebarRow: number;
};

export const INTERFACE_MIN = 85;
export const INTERFACE_MAX = 125;
export const CHAT_MIN = 12;
export const CHAT_MAX = 22;
export const ROW_MIN = 28;
export const ROW_MAX = 56;
export const ROW_COMFORTABLE = 40;

export const defaultSettings = (): Settings => ({
  appearance: "system",
  theme: "",
  uiFont: "",
  chatFont: "",
  interfaceSize: 100,
  chatSize: 15,
  sidebarRow: ROW_COMFORTABLE,
});

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function clampSettings(s: Settings): Settings {
  return {
    ...s,
    interfaceSize: clamp(s.interfaceSize, INTERFACE_MIN, INTERFACE_MAX),
    chatSize: clamp(s.chatSize, CHAT_MIN, CHAT_MAX),
    sidebarRow: clamp(s.sidebarRow, ROW_MIN, ROW_MAX),
  };
}

export type LayoutState = {
  width: number;
  height: number;
  sidebarWidth: number;
};

export const defaultLayout = (): LayoutState => ({
  width: 1280,
  height: 800,
  sidebarWidth: 272,
});

export function coerceSidebar(width: number): number {
  return Math.max(200, Math.min(520, width));
}

/** A team id names a file, so only letters and digits are allowed. */
export function safeTeamId(id: string): boolean {
  return /^[A-Za-z0-9]{1,32}$/.test(id);
}

export class SettingsStore {
  constructor(private paths: LaxPaths) {}

  private parse(text: string): Settings {
    const json = JSON.parse(text) as Partial<Settings>;
    const appearance = (json.appearance as Appearance) || "system";
    return clampSettings({
      appearance: ["system", "light", "dark"].includes(appearance) ? appearance : "system",
      theme: json.theme ?? "",
      uiFont: json.uiFont ?? "",
      chatFont: json.chatFont ?? "",
      interfaceSize: Number(json.interfaceSize) || 100,
      chatSize: Number(json.chatSize) || 15,
      sidebarRow: Number(json.sidebarRow) || ROW_COMFORTABLE,
    });
  }

  /** The shared file's settings, or defaults when it is missing or unreadable. */
  async load(): Promise<Settings> {
    try {
      return this.parse(await readFile(this.paths.configFile("settings.json"), "utf8"));
    } catch {
      return defaultSettings();
    }
  }

  /** A workspace's settings: its own file, else the shared file's, else defaults (Zig `loadTeam`). */
  async loadTeam(teamId: string): Promise<Settings> {
    if (safeTeamId(teamId)) {
      try {
        return this.parse(
          await readFile(this.paths.configFile(`settings/${teamId}.json`), "utf8"),
        );
      } catch {
        /* no file of its own yet */
      }
    }
    return this.load();
  }

  async save(settings: Settings): Promise<void> {
    await this.paths.ensureConfigDir();
    await writeFile(
      this.paths.configFile("settings.json"),
      JSON.stringify(clampSettings(settings), null, 2),
    );
  }

  /** Saves a workspace's settings to its own file (the shared file for an id that is no file name). */
  async saveTeam(teamId: string, settings: Settings): Promise<void> {
    if (!safeTeamId(teamId)) return this.save(settings);
    await this.paths.ensureConfigDir();
    await writeFile(
      this.paths.configFile(`settings/${teamId}.json`),
      JSON.stringify(clampSettings(settings), null, 2),
    );
  }

  async loadLayout(): Promise<LayoutState> {
    try {
      const text = await readFile(this.paths.configFile("layout.json"), "utf8");
      const json = JSON.parse(text) as Partial<LayoutState>;
      return {
        width: Number(json.width) || 1280,
        height: Number(json.height) || 800,
        sidebarWidth: Number(json.sidebarWidth) || 272,
      };
    } catch {
      return defaultLayout();
    }
  }

  async saveLayout(layout: LayoutState): Promise<void> {
    await this.paths.ensureConfigDir();
    await writeFile(
      this.paths.configFile("layout.json"),
      JSON.stringify(layout, null, 2),
    );
  }
}
