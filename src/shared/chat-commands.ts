export type CommandSource = "dispatch" | "provider" | "skill" | "file";

export interface CommandItem {
  name: string;
  description: string;
  source: CommandSource;
  run: "client" | "send";
}

export type CommandResolution =
  | { kind: "plain" }
  | { kind: "run"; item: CommandItem; args: string }
  | { kind: "unsupported"; name: string };

/** The DOM id of a menu row, so the textarea can name the active row in `aria-activedescendant`. */
export function commandOptionId(menuId: string, index: number): string {
  return `${menuId}-option-${index}`;
}

export interface ClearContext {
  disabledReason: string | null;
  pending: boolean;
  onRequest: () => void;
  confirm: { onConfirm: () => void; onClose: () => void } | null;
}

export const TERMINAL_ONLY_REASON = "This command works in the terminal only";

export const BUILTIN_COMMANDS: readonly CommandItem[] = [
  {
    name: "clear",
    description: "Clear the context and keep this chat",
    source: "dispatch",
    run: "send",
  },
  {
    name: "compact",
    description: "Summarize the conversation to free context",
    source: "provider",
    run: "send",
  },
  {
    name: "context",
    description: "Show what uses the context window",
    source: "provider",
    run: "send",
  },
  {
    name: "cost",
    description: "Show the usage of this account",
    source: "provider",
    run: "send",
  },
  {
    name: "effort",
    description: "Set the effort: low, medium, high, xhigh or max",
    source: "dispatch",
    run: "client",
  },
  {
    name: "model",
    description: "Switch the model, for example /model opus",
    source: "dispatch",
    run: "client",
  },
  {
    name: "rename",
    description: "Rename the session",
    source: "provider",
    run: "send",
  },
  {
    name: "usage",
    description: "Show the plan usage limits",
    source: "provider",
    run: "send",
  },
];

const COMMAND = /^\/([A-Za-z0-9][\w:.-]*)(?:\s+([\s\S]*))?$/;

/**
 * The command name and the arguments of a draft, or null when the draft is not a command.
 *
 * @remarks Only a slash at the start counts, so a command in the middle of a text is plain text.
 */
export function parseCommand(
  text: string,
): { name: string; args: string } | null {
  const match = COMMAND.exec(text.trim());
  if (match == null) return null;
  return { name: match[1] ?? "", args: (match[2] ?? "").trim() };
}

/**
 * What the chat does with a draft: send it as text, run a listed command, or refuse it.
 *
 * @remarks Default deny: a slash name that is not in `items` is refused, because the CLI sends an
 * unknown command to the model as plain text and a terminal-only command does nothing in chat.
 */
export function resolveCommand(
  text: string,
  items: readonly CommandItem[],
): CommandResolution {
  if (!text.trimStart().startsWith("/")) return { kind: "plain" };
  const parsed = parseCommand(text);
  if (parsed == null) return { kind: "unsupported", name: text.trim() };
  const item = items.find((c) => c.name === parsed.name);
  return item
    ? { kind: "run", item, args: parsed.args }
    : { kind: "unsupported", name: parsed.name };
}

/** The menu rows for a draft that is a bare `/name` prefix, or null when no menu shows. */
export function commandMenu(
  text: string,
  items: readonly CommandItem[],
): CommandItem[] | null {
  const match = /^\/([\w:.-]*)$/.exec(text);
  if (match == null) return null;
  const prefix = (match[1] ?? "").toLowerCase();
  return items.filter((c) => c.name.toLowerCase().startsWith(prefix));
}
