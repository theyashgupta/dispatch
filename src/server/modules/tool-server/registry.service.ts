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

type Entry = { chatId: string; file?: string };

function remove(file?: string) {
  if (!file) return;
  try {
    rmSync(file, { force: true });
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
  constructor(readonly host: string) {}
  resolve(header?: string) {
    const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
    if (!token) return;
    const candidate = hash("sha256", token, "buffer");
    let chatId: string | undefined;
    for (const [digest, entry] of this.#entries)
      if (timingSafeEqual(candidate, digest)) chatId = entry.chatId;
    return chatId;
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
    for (const [previous, entry] of this.#entries)
      if (entry.chatId === chatId) this.#revoke(previous);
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
    this.#entries.set(digest, { chatId, file });
    return {
      file,
      mcp: provider === "codex" ? { url, http_headers: headers } : undefined,
      revoke: this.#cleanup(digest),
    };
  }
}
