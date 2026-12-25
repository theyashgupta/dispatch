import {
  resolveCommand,
  TERMINAL_ONLY_REASON,
} from "../../../shared/chat-commands.js";
import { MODE_CHARACTERS } from "../../../shared/session-input-rules.js";
import { ValidationError } from "../../shared/errors/index.js";
import { getProvider } from "./providers.service.js";
import { chatCommands } from "./utils/index.js";

/**
 * Check the normalized line so control characters cannot hide a mode key.
 * @remarks Only a terminal interprets a leading mention as an input mode. Slash commands must belong to the folder and run on the server.
 */
export async function assertTypable(
  text: string,
  cwd: string,
  runtime: "stream" | "tmux",
  providerId: string,
): Promise<void> {
  if (providerId === "codex") {
    if (!text.trim()) throw new ValidationError("invalid-text");
    return;
  }
  const line = getProvider(providerId).pane.typedLine(text);
  if (line === "") {
    throw new ValidationError("invalid-text", {
      reason: "text is empty after control characters are removed",
    });
  }
  if (line.startsWith("/")) {
    const resolved = resolveCommand(
      line,
      await chatCommands(cwd, undefined, runtime),
    );
    if (
      resolved.kind === "unsupported" ||
      (resolved.kind === "run" && resolved.item.run === "client")
    ) {
      throw new ValidationError("command-unsupported", {
        reason: TERMINAL_ONLY_REASON,
        message: TERMINAL_ONLY_REASON,
      });
    }
    return;
  }
  if (runtime === "stream" && line.startsWith("@")) return;
  if (MODE_CHARACTERS.has(line.charAt(0))) {
    throw new ValidationError("invalid-text", {
      reason: "text starts with a mode character",
    });
  }
}
