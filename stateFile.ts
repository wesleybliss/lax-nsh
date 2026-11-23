/**
 * Last-used workspace — port of Zig `src/app/state_file.zig`
 * (`~/.config/lax/state.json`).
 */
import { readFile, writeFile } from "fs/promises";
import type { LaxPaths } from "./paths";

export type AppState = { lastTeam: string };

export async function loadAppState(paths: LaxPaths): Promise<AppState> {
  try {
    const text = await readFile(paths.configFile("state.json"), "utf8");
    const json = JSON.parse(text) as { last_team?: string; lastTeam?: string };
    return { lastTeam: json.last_team || json.lastTeam || "" };
  } catch {
    return { lastTeam: "" };
  }
}

export async function saveAppState(paths: LaxPaths, state: AppState): Promise<void> {
  await paths.ensureConfigDir();
  // Zig wire shape uses snake_case `last_team`
  await writeFile(
    paths.configFile("state.json"),
    JSON.stringify({ last_team: state.lastTeam }, null, 2),
  );
}
