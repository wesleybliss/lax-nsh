import { mkdir } from "fs/promises";
import * as os from "os";
import * as path from "path";
import process from "process";

export type LaxPaths = {
  configRoot: string;
  cacheRoot: string;
  ensureConfigDir(): Promise<void>;
  ensureCacheDir(): Promise<void>;
  configFile(name: string): string;
  configDir(name: string): Promise<string>;
  cacheDir(name: string): Promise<string>;
  runtimeTempDir(): Promise<string>;
};

function env(name: string): string | undefined {
  try {
    return process.env?.[name] || undefined;
  } catch {
    return undefined;
  }
}

export function createLaxPaths(): LaxPaths {
  const home = env("HOME") || env("USERPROFILE") || os.homedir?.() || ".";
  const xdgConfig = env("XDG_CONFIG_HOME");
  const xdgCache = env("XDG_CACHE_HOME");
  const xdgRuntime = env("XDG_RUNTIME_DIR") || env("TMPDIR") || "/tmp";
  const configRoot = path.join(
    xdgConfig && xdgConfig.length > 0 ? xdgConfig : path.join(home, ".config"),
    "lax",
  );
  const cacheRoot = path.join(
    xdgCache && xdgCache.length > 0 ? xdgCache : path.join(home, ".cache"),
    "lax",
  );

  return {
    configRoot,
    cacheRoot,
    async ensureConfigDir() {
      await mkdir(configRoot, { recursive: true });
      await mkdir(path.join(configRoot, "themes"), { recursive: true });
      await mkdir(path.join(configRoot, "custom", "themes"), { recursive: true });
      await mkdir(path.join(configRoot, "settings"), { recursive: true });
    },
    async ensureCacheDir() {
      await mkdir(cacheRoot, { recursive: true });
      await mkdir(path.join(cacheRoot, "images"), { recursive: true });
      await mkdir(path.join(cacheRoot, "pasted"), { recursive: true });
    },
    configFile(name: string) {
      return path.join(configRoot, name);
    },
    async configDir(name: string) {
      const dir = path.join(configRoot, name);
      await mkdir(dir, { recursive: true });
      return dir;
    },
    async cacheDir(name: string) {
      const dir = path.join(cacheRoot, name);
      await mkdir(dir, { recursive: true });
      return dir;
    },
    async runtimeTempDir() {
      const dir = path.join(xdgRuntime, `lax-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      await mkdir(dir, { recursive: true });
      return dir;
    },
  };
}

export function epochMs(): number {
  return Date.now();
}

export function homeDir(): string {
  return env("HOME") || env("USERPROFILE") || os.homedir?.() || ".";
}
