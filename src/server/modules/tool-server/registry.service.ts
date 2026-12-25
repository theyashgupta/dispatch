import { hash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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

function redactor(digest: string) {
  return (text: string) =>
    text.replace(
      /(?:Bearer +)?([\w-]{43})(?![\w-])/gi,
      (match: string, token: string) =>
        hash("sha256", token) === digest ? "[redacted]" : match,
    );
}

export class ToolRegistry {
  readonly #entries = new Map<string, Entry>();
  constructor(private readonly url: string) {}
  resolve(header?: string) {
    const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
    return token ? this.#entries.get(hash("sha256", token))?.chatId : undefined;
  }
  #revoke(digest: string) {
    const entry = this.#entries.get(digest);
    this.#entries.delete(digest);
    remove(entry?.file);
  }
  #cleanup(digest: string) {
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
    const token = randomBytes(32).toString("base64url");
    const digest = hash("sha256", token);
    const headers = { Authorization: "Bearer " + token };
    let file: string | undefined;
    if (provider === "claude") {
      mkdirSync(DISPATCH_DIR, { recursive: true, mode: 0o700 });
      file = join(DISPATCH_DIR, "mcp-" + randomUUID() + ".json");
      const config = {
        mcpServers: { dispatch: { type: "http", url: this.url, headers } },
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
    for (const [previous, entry] of this.#entries)
      if (entry.chatId === chatId) this.#revoke(previous);
    this.#entries.set(digest, { chatId, file });
    return {
      file,
      mcp:
        provider === "codex"
          ? { url: this.url, http_headers: headers }
          : undefined,
      revoke: this.#cleanup(digest),
      redact: redactor(digest),
    };
  }
}
