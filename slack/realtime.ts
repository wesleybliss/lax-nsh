import { connect, type WebSocketConnection } from "websocket";

/** Real-time socket for session (`xoxc`) tokens. */
export class RealtimeSocket {
  private conn: WebSocketConnection | null = null;
  private pending: string[] = [];
  private waiter: ((v: string | null) => void) | null = null;
  private nextId = 1;
  private closed = false;
  private readLoop: Promise<void> | null = null;

  constructor(
    public teamId: string,
    public token: string,
    public cookie: string,
  ) {}

  async connect(): Promise<void> {
    const path =
      `/?token=${encodeURIComponent(this.token)}` +
      `&gateway_server=${this.teamId}-1` +
      `&slack_client=desktop` +
      `&batch_presence_aware=1` +
      `&no_query_on_subscribe=1`;
    this.conn = await connect(`wss://wss-primary.slack.com${path}`, {
      headers: {
        Origin: "https://app.slack.com",
        Cookie: `d=${this.cookie}`,
      },
    });
    this.closed = false;
    this.pending = [];
    this.readLoop = this._pump();
  }

  private async _pump() {
    const conn = this.conn;
    if (!conn) return;
    try {
      while (!this.closed) {
        const msg = await conn.read();
        if (msg == null) {
          this.closed = true;
          break;
        }
        const text =
          typeof msg === "string"
            ? msg
            : new TextDecoder().decode(msg);
        if (this.waiter) {
          const w = this.waiter;
          this.waiter = null;
          w(text);
        } else {
          this.pending.push(text);
        }
      }
    } catch {
      this.closed = true;
    } finally {
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w(null);
      }
    }
  }

  async next(timeoutMs = 1000): Promise<string | null> {
    if (this.pending.length > 0) return this.pending.shift()!;
    if (this.closed || !this.conn) return null;
    return await new Promise<string | null>((resolve) => {
      this.waiter = resolve;
      setTimeout(() => {
        if (this.waiter === resolve) {
          this.waiter = null;
          resolve(null);
        }
      }, timeoutMs);
    });
  }

  async send(json: string): Promise<void> {
    await this.conn?.write(json);
  }

  async ping(): Promise<void> {
    await this.send(`{"type":"ping","id":${this.nextId++}}`);
  }

  async close(): Promise<void> {
    this.closed = true;
    try {
      await this.conn?.close();
    } catch {
      /* ignore */
    }
    try {
      this.conn?.dispose();
    } catch {
      /* ignore */
    }
    this.conn = null;
    await this.readLoop?.catch(() => undefined);
    this.readLoop = null;
  }

  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
