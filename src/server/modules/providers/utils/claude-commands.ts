import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BUILTIN_COMMANDS,
  type CommandItem,
} from "../../../../shared/chat-commands.js";

const NAME = /^[A-Za-z0-9][\w.-]*$/;
const DESCRIPTION_MAX = 100;
const OVERLAY_COMMANDS = new Set(["context", "usage", "cost"]);

const READ_MAX_BYTES = 8 * 1024;

/**
 * The first 8 KB of a regular file, or null when it is missing, not a regular file, or unreadable.
 *
 * @remarks The menu needs the frontmatter and one line only. A link is never followed, so a project
 * cannot make the menu read a file outside its own folder.
 */
async function readText(file: string): Promise<string | null> {
  try {
    if (!(await fsp.lstat(file)).isFile()) return null;
    const handle = await fsp.open(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
    );
    try {
      const buffer = Buffer.alloc(READ_MAX_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, READ_MAX_BYTES, 0);
      return buffer.toString("utf8", 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** The entry names of a folder, or none when it is missing. */
async function names(dir: string): Promise<string[]> {
  try {
    return (await fsp.readdir(dir)).sort();
  } catch {
    return [];
  }
}

/** The frontmatter fields as raw lines and the body of a markdown file. */
function split(text: string): { fields: string[]; body: string } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") return { fields: [], body: text };
  const end = lines.indexOf("---", 1);
  if (end === -1) return { fields: [], body: text };
  return { fields: lines.slice(1, end), body: lines.slice(end + 1).join("\n") };
}

/**
 * The first line of the `description:` field, also when it is a block scalar.
 *
 * @remarks A full YAML parse is not needed: the menu shows one line.
 */
function fieldDescription(fields: string[]): string {
  const at = fields.findIndex((l) => l.startsWith("description:"));
  if (at === -1) return "";
  let value = (fields[at] ?? "").slice("description:".length).trim();
  if (/^[>|][+-]?$/.test(value)) value = (fields[at + 1] ?? "").trim();
  return value.replace(/^(["'])(.*)\1$/, "$2");
}

/** The menu entry of one markdown file, or null when a skill hides itself from the user. */
function itemOf(
  name: string,
  text: string,
  source: "file" | "skill",
): CommandItem | null {
  const { fields, body } = split(text);
  if (fields.some((l) => /^user-invocable:\s*false\s*$/.test(l))) return null;
  const first = body.split("\n").find((l) => l.trim() !== "") ?? "";
  const description = fieldDescription(fields) || first.trim();
  return {
    name,
    description: description.slice(0, DESCRIPTION_MAX),
    source,
    run: "send",
  };
}

/** The items of one `.claude` folder: its command files and its skill folders. */
async function scan(base: string): Promise<CommandItem[]> {
  const out: CommandItem[] = [];
  for (const file of await names(path.join(base, "commands"))) {
    const name = file.endsWith(".md") ? file.slice(0, -3) : "";
    if (!NAME.test(name)) continue;
    const text = await readText(path.join(base, "commands", file));
    const item = text === null ? null : itemOf(name, text, "file");
    if (item) out.push(item);
  }
  for (const name of await names(path.join(base, "skills"))) {
    if (!NAME.test(name)) continue;
    const dir = path.join(base, "skills", name);
    const stat = await fsp.lstat(dir).catch(() => null);
    if (!stat?.isDirectory()) continue;
    const text = await readText(path.join(dir, "SKILL.md"));
    const item = text === null ? null : itemOf(name, text, "skill");
    if (item) out.push(item);
  }
  return out;
}

/**
 * The slash commands a chat offers: the built-in ones, then the user and project commands and skills.
 *
 * @remarks Names come from the folder listing only, never from a request. The project wins over the
 * user, and a name that a built-in command owns is skipped. A tmux card leaves out the commands that open an overlay
 * in the TUI, because the overlay waits for Escape. A `cwd` that is not absolute scans the user folder only.
 */
export async function chatCommands(
  cwd: string,
  home = os.homedir(),
  runtime: "stream" | "tmux" = "stream",
): Promise<CommandItem[]> {
  const builtin = new Set(BUILTIN_COMMANDS.map((c) => c.name));
  const found = new Map<string, CommandItem>();
  const bases = [path.join(home, ".claude")];
  if (path.isAbsolute(cwd)) bases.push(path.join(cwd, ".claude"));
  for (const base of bases) {
    for (const item of await scan(base)) {
      if (!builtin.has(item.name)) found.set(item.name, item);
    }
  }
  const scanned = [...found.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const own =
    runtime === "tmux"
      ? BUILTIN_COMMANDS.filter((c) => !OVERLAY_COMMANDS.has(c.name))
      : BUILTIN_COMMANDS;
  return [...own, ...scanned];
}
