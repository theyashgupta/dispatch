import { hash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  mkdirSync,
  rmSync,
  writeFileSync,
  chmodSync,
  lstatSync,
} from "node:fs";
import { join } from "node:path";
import { DISPATCH_DIR } from "../../shared/config/index.js";

type Entry = { chatId: string; file?: string; requests: number[] };

function remove(file?: string) {
  if (!file) return;
  try {
    rmSync(file, { force: true });
    return true;
  } catch {
    console.warn("Cannot remove the chat tool configuration.");
  }
}

const directory = join(DISPATCH_DIR, "mcp-tools");

export function clearToolFiles() {
  rmSync(directory, { recursive: true, force: true });
}

export class ToolRegistry {
  readonly #entries = new Map<Buffer, Entry>();
  constructor(
    readonly host: string,
    private readonly now: () => number = Date.now,
  ) {}
  resolve(header?: string) {
    const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
    if (!token) return;
    const candidate = hash("sha256", token, "buffer");
    let match: Entry | undefined;
    for (const [digest, entry] of this.#entries)
      if (timingSafeEqual(candidate, digest)) match = entry;
    if (match?.file && remove(match.file)) delete match.file;
    return match?.chatId;
  }
  allow(chatId: string) {
    for (const entry of this.#entries.values()) {
      if (entry.chatId !== chatId) continue;
      const now = this.now();
      const requests = entry.requests;
      while (requests.length && requests[0] <= now - 60000) requests.shift();
      if (requests.length >= 120) return false;
      requests.push(now);
      return true;
    }
    return false;
  }
  revoke(chatId: string) {
    for (const [digest, entry] of this.#entries)
      if (entry.chatId === chatId) this.#revoke(digest);
  }
  #revoke(digest: Buffer) {
    const entry = this.#entries.get(digest);
    this.#entries.delete(digest);
    remove(entry?.file);
  }
  #cleanup(digest: Buffer) {
    return () => this.#revoke(digest);
  }
  clear() {
    for (const digest of this.#entries.keys()) this.#revoke(digest);
  }
  /**
   * Scope credentials to a child so its late exit cannot revoke a replacement.
   * @remarks Adapted from T3 Code's McpSessionRegistry.
   */
  issue(chatId: string, provider: string) {
    this.revoke(chatId);
    const url = `http://${this.host}/mcp`;
    const token = randomBytes(32).toString("base64url");
    const digest = hash("sha256", token, "buffer");
    const headers = { Authorization: "Bearer " + token };
    let file: string | undefined;
    if (provider === "claude") {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (!lstatSync(directory).isDirectory())
        throw new Error("Invalid chat tool directory.");
      chmodSync(directory, 0o700);
      file = join(directory, randomUUID() + ".json");
      const config = {
        mcpServers: { dispatch: { type: "http", url, headers } },
      };
      try {
        writeFileSync(file, JSON.stringify(config), {
          mode: 0o600,
          flag: "wx",
        });
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code !== "EEXIST"
        )
          remove(file);
        throw new Error("Cannot create the chat tool configuration.");
      }
    }
    this.#entries.set(digest, { chatId, file, requests: [] });
    return {
      file,
      mcp: provider === "codex" ? { url, http_headers: headers } : undefined,
      revoke: this.#cleanup(digest),
    };
  }
}
