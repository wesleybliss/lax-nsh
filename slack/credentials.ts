/** Session credentials — wire format matches Zig `src/slack/desktop/root.zig`. */

export type WorkspaceCred = {
  teamId: string;
  name: string;
  url: string;
  token: string;
};

export type Credentials = {
  /** `d` cookie value, URL-encoded as Zig stores it (`xoxd-…%2B…`). Never log. */
  cookie: string;
  workspaces: WorkspaceCred[];
};

export type CredentialResult =
  | { ok: true; credentials: Credentials }
  | { ok: false; message: string };

export interface CredentialSource {
  loadSavedSession(): Promise<CredentialResult>;
  saveSession(credentials: Credentials): Promise<void>;
  clearSession(): Promise<void>;
  extractFromDesktop(): Promise<CredentialResult>;
}

type WireWorkspace = {
  team_id?: string;
  teamId?: string;
  name?: string;
  url?: string;
  token?: string;
};

/**
 * Cookie must stay URL-encoded in the `Cookie: d=…` header (Zig).
 * A decoded value with `+` / `=` breaks Slack auth.
 */
export function normalizeCookie(cookie: string): string {
  const c = cookie.trim();
  if (!c.startsWith("xoxd-")) return c;
  if (/%[0-9A-Fa-f]{2}/.test(c)) return c;
  return encodeURIComponent(c);
}

function normalizeWorkspace(w: WireWorkspace): WorkspaceCred | null {
  const teamId = (w.team_id || w.teamId || "").trim();
  const token = (w.token || "").trim();
  const url = (w.url || "").trim().replace(/\/+$/, "");
  if (!token.startsWith("xoxc-") || !url) return null;
  return {
    teamId: teamId || /T[A-Z0-9]+/.exec(token)?.[0] || "Tunknown",
    name: (w.name || "").trim() || "Workspace",
    url,
    token,
  };
}

export function credentialsFromJson(text: string): Credentials {
  const map = JSON.parse(text) as {
    cookie?: string;
    workspaces?: WireWorkspace[];
  };
  const cookie = normalizeCookie(map.cookie || "");
  const workspaces = (map.workspaces ?? [])
    .map(normalizeWorkspace)
    .filter((w): w is WorkspaceCred => w != null);
  if (workspaces.length === 0 || !cookie.startsWith("xoxd-")) {
    throw new Error("format changed");
  }
  return { cookie, workspaces };
}

/** Zig keyring wire: snake_case `team_id`. */
export function credentialsToJson(c: Credentials): string {
  return JSON.stringify({
    cookie: normalizeCookie(c.cookie),
    workspaces: c.workspaces.map((w) => ({
      team_id: w.teamId,
      name: w.name,
      url: w.url,
      token: w.token,
    })),
  });
}

export function credentialsFromManual(
  url: string,
  token: string,
  cookie: string,
): Credentials {
  const tok = token.trim();
  const teamId = /T[A-Z0-9]+/.exec(tok)?.[0] ?? "Tmanual";
  let name = url.replace(/^https?:\/\//, "").split(".")[0];
  if (!name) name = "Workspace";
  return {
    cookie: normalizeCookie(cookie),
    workspaces: [
      {
        teamId,
        name,
        url: url.trim().replace(/\/+$/, ""),
        token: tok,
      },
    ],
  };
}
