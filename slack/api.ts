/** Slack Web API client — port of Zig `src/slack/http.zig`. */

export class SlackApiException extends Error {
  constructor(
    public slackError: string,
    public status = 0,
    public retryAfterSec = 0,
  ) {
    super(slackError);
    this.name = "SlackApiException";
  }

  get isAuthError(): boolean {
    return [
      "invalid_auth",
      "token_revoked",
      "token_expired",
      "not_authed",
      "account_inactive",
      "no_permission",
    ].includes(this.slackError);
  }
}

export type JsonMap = Record<string, unknown>;

export function asObj(v: unknown): JsonMap | null {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as JsonMap;
  return null;
}

export function str(o: JsonMap | null | undefined, key: string): string | null {
  if (!o) return null;
  const v = o[key];
  if (v == null) return null;
  if (typeof v === "string") return v;
  return String(v);
}

export function boolVal(o: JsonMap | null | undefined, key: string): boolean | null {
  if (!o) return null;
  const v = o[key];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v === "true";
  return null;
}

export function intVal(o: JsonMap | null | undefined, key: string): number | null {
  if (!o) return null;
  const v = o[key];
  if (typeof v === "number") return Math.trunc(v);
  if (typeof v === "string") {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function arr(o: JsonMap | null | undefined, key: string): unknown[] {
  if (!o) return [];
  const v = o[key];
  return Array.isArray(v) ? v : [];
}

export function obj(o: JsonMap | null | undefined, key: string): JsonMap | null {
  return asObj(o?.[key]);
}

export function nextCursor(o: JsonMap): string | null {
  const meta = obj(o, "response_metadata");
  const cursor = str(meta, "next_cursor");
  return cursor && cursor.length > 0 ? cursor : null;
}

export class SlackApi {
  readonly base: string;

  constructor(
    baseUrl: string,
    public token: string,
    public cookie: string,
    public userAgent = "lax-slack-clone/0.1.0",
  ) {
    this.base = baseUrl.replace(/\/+$/, "");
  }

  /** Zig uses a short connect timeout; without one, a bad cookie/DNS hangs forever. */
  private static readonly TIMEOUT_MS = 15_000;

  async call(method: string, params: Record<string, string> = {}): Promise<JsonMap> {
    let attempt = 0;
    while (true) {
      const body = new URLSearchParams({ token: this.token, ...params });
      let response: Response;
      try {
        response = await fetch(`${this.base}/api/${method}`, {
          method: "POST",
          headers: {
            Cookie: `d=${this.cookie}`,
            "User-Agent": this.userAgent,
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: "https://app.slack.com",
          },
          body: body.toString(),
          signal: AbortSignal.timeout(SlackApi.TIMEOUT_MS),
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const code =
          e && typeof e === "object" && "code" in e
            ? String((e as { code?: string }).code)
            : "";
        if (code === "ERR_ACCESS_DENIED" || /not granted/i.test(msg)) {
          throw new SlackApiException(`access_denied:${msg}`, 0);
        }
        if (
          (e instanceof DOMException && e.name === "TimeoutError") ||
          /aborted|timeout/i.test(msg)
        ) {
          throw new SlackApiException(`timeout:${method}`, 0);
        }
        throw new SlackApiException(`network:${msg}`, 0);
      }
      if (response.status === 429) {
        const wait = Math.min(
          60,
          Math.max(1, parseInt(response.headers.get("retry-after") || "1", 10) || 1),
        );
        if (attempt >= 2) {
          throw new SlackApiException("rate_limited", 429, wait);
        }
        attempt++;
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        throw new SlackApiException(`http_${response.status}`, response.status);
      }
      const root = (await response.json()) as JsonMap;
      if (root.ok === true) return root;
      throw new SlackApiException(str(root, "error") || "unknown", response.status);
    }
  }

  /** Private file/thumb download (cookie + token). */
  async download(url: string): Promise<Uint8Array> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          Cookie: `d=${this.cookie}`,
          Authorization: `Bearer ${this.token}`,
          "User-Agent": this.userAgent,
        },
        signal: AbortSignal.timeout(SlackApi.TIMEOUT_MS),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new SlackApiException(`network:${msg}`, 0);
    }
    if (response.status < 200 || response.status >= 300) {
      throw new SlackApiException(`http_${response.status}`, response.status);
    }
    const buf = await response.arrayBuffer();
    return new Uint8Array(buf);
  }

  /**
   * POST multipart body to a signed upload URL from `files.getUploadURL`
   * (Zig `Api.upload` — no token/cookie on the signed URL).
   */
  async upload(url: string, body: Uint8Array, contentType: string): Promise<void> {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": contentType,
        "User-Agent": this.userAgent,
      },
      body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new SlackApiException(`http_${response.status}`, response.status);
    }
  }
}

const UPLOAD_BOUNDARY = "----LaxSlackUploadBoundary7MA4YWxk";

/** Multipart head/tail around one file — Zig `multipartParts`. */
export function multipartParts(filename: string): { head: Uint8Array; tail: Uint8Array; contentType: string } {
  const safe = filename.replace(/["\r\n]/g, "_");
  const head = `--${UPLOAD_BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${safe}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const tail = `\r\n--${UPLOAD_BOUNDARY}--\r\n`;
  return {
    head: new TextEncoder().encode(head),
    tail: new TextEncoder().encode(tail),
    contentType: `multipart/form-data; boundary=${UPLOAD_BOUNDARY}`,
  };
}
