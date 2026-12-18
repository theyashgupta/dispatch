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
  | "resume-failed"
  | "resume-not-ready"
  | "busy"
  | "no-session"
  | "legacy"
  | "account"
  | "workspace-missing";

/**
 * Relaunch claude inside a card's live shell session: the Run Claude button, and the same
 * command the person could type by hand with the right flags.
 *
 * @remarks Wait mode requires a saved conversation and leaves the parked state in place
 * until the caller receives the readiness result.
 * @remarks Refuses with `busy` unless the pane's root shell owns the foreground, no start or
 * relaunch of the same card is in flight and the card is not paused, because two overlapping
 * `send-keys -l` interleave on one shell line; refuses with `legacy` for a session created by an older build, whose pane root
 * is claude itself and would receive the line as prompt input. Resumes the conversation the hooks channel recorded (`--resume <id>`) and
 * otherwise starts a new one: `--continue` was measured to refuse even with a transcript on
 * disk for the cwd. A recorded id Claude refuses ("No conversation found", a session killed
 * before its transcript was flushed) is dropped, so the next click starts fresh instead of
 * failing forever. The built env is deliberately unused, since the shell already holds the
 * hook token. A failed move can leave the shell on a different account, so every relaunch
 * restores the recorded account first. The recorded turn state is dropped,
 * because an interrupted turn sends no Stop hook. A missing session workspace folder
 * refuses with `workspace-missing` and moves the card to Needs input, because tmux would start
 * the pane in the home folder.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 */
export async function runClaude(
  cardId: string,
  options?: { wait: boolean },
): Promise<RunClaudeOutcome> {
  const card = store.getCard(cardId);
  const tmuxSession = card?.tmuxSession;
  if (!card || !tmuxSession || !card.activeSessionId) return "no-session";
  return withCardLock(cardId, () =>
    relaunch(card, tmuxSession, options?.wait === true),
  );
}

async function relaunch(
  card: Card,
  tmuxSession: string,
  wait: boolean,
): Promise<RunClaudeOutcome> {
  const sessionId = card.activeSessionId;
  if (!sessionId) return "no-session";
  if (!(await hasSession(`=${tmuxSession}`))) return "no-session";
  if (!(await sessionEnvHas(`=${tmuxSession}`, SHELL_SESSION_ENV)))
    return "legacy";
  if (!(await paneAtPrompt(`=${tmuxSession}:`))) return "busy";

  if (card.activeSessionId !== sessionId) return "busy";
  const recorded = card.sessions?.find((s) => s.id === sessionId);
  const previous = canonicalAccountId(recorded?.claudeAccountId);
  const attempted = wait ? recorded?.claudeSessionId : card.claudeSessionId;
  if (wait && (!attempted || recorded?.state !== "released"))
    return "resume-failed";
  const root = recorded ? rootOf(card, recorded) : "";
  if (recorded && root !== "" && !(await isFolder(root))) {
    if (wait) return "workspace-missing";
    await markNeedsInput(
      card,
      recorded,
      "resume_failed",
      `resume: Resume failed: workspace-missing: ${root}`,
    );
    return "workspace-missing";
  }
  const account = await resolveLaunchAccount(
    recorded
      ? await applyPendingAtLaunch(card.id, recorded.id)
      : DEFAULT_CLAUDE_ACCOUNT_ID,
  ).catch(() => null);
  if (account == null) return "account";
  await pointShellAt(tmuxSession, account, recorded?.workspacePath);

  const { argv } = await buildLaunch(
    account,
    attempted ? ["--resume", attempted] : [],
    existingHooks(card),
    card,
    undefined,
    recorded?.modelChoice,
  );
  await typeLaunchLine(tmuxSession, argv);
  await recordLaunchModel(card.id, sessionId, argv);
  forgetTurnState(card.id, sessionId);
  const ready = awaitReplReady(
    tmuxSession,
    wait && previous !== canonicalAccountId(account.id),
  )
    .then(() => {
      markRelaunched(card.id, sessionId);
      return "launched" as const;
    })
    .catch(async (err: unknown) => {
      if (
        attempted &&
        err instanceof StartStepError &&
        RESUME_MISSING.test(err.stderr)
      ) {
        await store.markClaudeSessionMissing(card.id, sessionId, attempted);
        if (!wait)
          console.warn(
            `[run-claude] recorded conversation missing for card ${card.id}`,
          );
        return "resume-failed" as const;
      }
      console.warn(
        `[run-claude] claude did not reach READY for card ${card.id}`,
      );
      return "resume-not-ready" as const;
    });
  if (wait) return ready;
  void ready;
  const live = store
    .getCard(card.id)
    ?.sessions?.find((s) => s.id === sessionId);
  if (live?.state === "released") {
    await store.setSessionStateIfSession(card.id, live.id, "idle");
  }
  return "launched";
}
