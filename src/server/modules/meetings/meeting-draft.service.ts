import { run } from "../../shared/exec/index.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { managedClaudeEnv } from "../../services/orchestration/claude-accounts.js";
import {
  buildPastePrompt,
  parseActionItems,
  type ActionDraft,
} from "./utils/index.js";

export interface MeetingDraftInput {
  meeting: string;
  notes: string;
  me?: string;
}

/**
 * Draft the user's action items from pasted meeting notes through one headless `claude -p` run.
 *
 * @remarks The prompt goes on stdin, never argv, because up to 100000 characters of notes would
 * otherwise be visible in the process list. A paste is one meeting, so any meeting, date or link
 * line the model echoes is dropped and each key appears once.
 */
export async function generateMeetingDrafts(
  input: MeetingDraftInput,
  signal?: AbortSignal,
): Promise<ActionDraft[]> {
  const claudePath = (await resolveBinaryPath("claude")) ?? "claude";
  const { stdout } = await run(
    claudePath,
    [
      "-p",
      "--output-format",
      "text",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
    ],
    {
      cwd: DISPATCH_DIR,
      timeout: 150_000,
      maxBuffer: 10 * 1024 * 1024,
      signal,
      killEscalationMs: 5_000,
      stopAtShutdown: true,
      env: managedClaudeEnv(),
      input: buildPastePrompt(input.meeting, input.notes, input.me),
    },
  );
  const drafts: ActionDraft[] = [];
  for (const { key, title, description } of parseActionItems(stdout)) {
    if (!drafts.some((draft) => draft.key === key)) {
      drafts.push({ key, title, description });
    }
  }
  return drafts;
}
