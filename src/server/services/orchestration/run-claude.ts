import type { Card } from "../../../shared/types.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../shared/types.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  hasSession,
  paneAtPrompt,
  sessionEnvHas,
} from "../../shared/tmux/index.js";
import { withCardLock } from "./card-lock.js";
import { canonicalAccountId, resolveLaunchAccount } from "./claude-accounts.js";
import { isFolder } from "./resume-session.js";
import { pointShellAt } from "./session-account-move.js";
import { applyPendingAtLaunch } from "./session-model.js";
import { forgetTurnState, markRelaunched } from "./session-turn.js";
import { markNeedsInput, rootOf } from "./supervisor-record.js";
import {
  awaitReplReady,
  buildLaunch,
  existingHooks,
  RESUME_MISSING,
  SHELL_SESSION_ENV,
  StartStepError,
  recordLaunchModel,
  typeLaunchLine,
} from "./steps.js";

export type RunClaudeOutcome =
  | "launched"
  | "busy"
  | "no-session"
  | "legacy"
  | "account"
  | "workspace-missing";

/**
 * Relaunch claude inside a card's live shell session: the Run Claude button, and the same
 * command the person could type by hand with the right flags.
 *
 * @remarks Refuses with `busy` unless the pane's root shell owns the foreground, no start or
 * relaunch of the same card is in flight and the card is not paused, because two overlapping
 * `send-keys -l` interleave on one shell line; refuses with `legacy` for a session created by an older build, whose pane root
 * is claude itself and would receive the line as prompt input. Resumes the conversation the hooks channel recorded (`--resume <id>`) and
 * otherwise starts a new one: `--continue` was measured to refuse even with a transcript on
 * disk for the cwd. A recorded id Claude refuses ("No conversation found", a session killed
 * before its transcript was flushed) is dropped, so the next click starts fresh instead of
 * failing forever. The built env is deliberately unused, since the shell already holds the
 * hook token and `CLAUDE_CONFIG_DIR` from session creation; the recorded turn state is dropped,
 * because an interrupted turn sends no Stop hook; a queued account is applied first and
 * then typed into the shell. A missing session workspace folder
 * refuses with `workspace-missing` and moves the card to Needs input, because tmux would start
 * the pane in the home folder.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function runClaude(cardId: string): Promise<RunClaudeOutcome> {
  const card = store.getCard(cardId);
  const tmuxSession = card?.tmuxSession;
  if (!card || !tmuxSession || !card.activeSessionId) return "no-session";
  return withCardLock(cardId, () => relaunch(card, tmuxSession));
}

async function relaunch(
  card: Card,
  tmuxSession: string,
): Promise<RunClaudeOutcome> {
  if (!(await hasSession(`=${tmuxSession}`))) return "no-session";
  if (!(await sessionEnvHas(`=${tmuxSession}`, SHELL_SESSION_ENV)))
    return "legacy";
  if (!(await paneAtPrompt(`=${tmuxSession}:`))) return "busy";

  const recorded = card.sessions?.find((s) => s.id === card.activeSessionId);
  const root = recorded ? rootOf(card, recorded) : "";
  if (recorded && root !== "" && !(await isFolder(root))) {
    await markNeedsInput(
      card,
      recorded,
      "resume_failed",
      `resume: Resume failed: workspace-missing: ${root}`,
    );
    return "workspace-missing";
  }
  const shellAccountId = canonicalAccountId(recorded?.claudeAccountId);
  const account = await resolveLaunchAccount(
    recorded
      ? await applyPendingAtLaunch(card.id, recorded.id)
      : DEFAULT_CLAUDE_ACCOUNT_ID,
  ).catch(() => null);
  if (account == null) return "account";
  if (canonicalAccountId(account.id) !== shellAccountId) {
    await pointShellAt(tmuxSession, account, recorded?.workspacePath);
  }

  const attempted = card.claudeSessionId;
  const { argv } = await buildLaunch(
    account,
    attempted ? ["--resume", attempted] : [],
    existingHooks(card),
    card,
  );
  await typeLaunchLine(tmuxSession, argv);
  await recordLaunchModel(card.id, card.activeSessionId, argv);
  forgetTurnState(card.id, card.activeSessionId);
  void awaitReplReady(tmuxSession)
    .then(() => markRelaunched(card.id, card.activeSessionId as string))
    .catch(async (err: unknown) => {
      if (
        attempted !== undefined &&
        err instanceof StartStepError &&
        RESUME_MISSING.test(err.stderr)
      ) {
        await store.markClaudeSessionMissing(
          card.id,
          card.activeSessionId,
          attempted,
        );
        console.warn(
          `[run-claude] recorded conversation missing for card ${card.id}; the next relaunch falls back to the previous conversation`,
        );
        return;
      }
      console.warn(
        `[run-claude] claude did not reach READY for card ${card.id}`,
      );
    });
  const live = store
    .getCard(card.id)
    ?.sessions?.find((s) => s.id === card.activeSessionId);
  if (live?.state === "released") {
    await store.setSessionStateIfSession(card.id, live.id, "idle");
  }
  return "launched";
}
