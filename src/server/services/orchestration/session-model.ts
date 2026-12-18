import type {
  SessionModelChoice,
  SessionModelResult,
  SessionModelState,
} from "../../../shared/session-model.js";
import { footer } from "../../modules/providers/index.js";
import { statusModel } from "../../shared/tmux/index.js";
import { KEYLESS_STATES } from "../../../shared/session-input-rules.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type Card,
  type Session,
} from "../../../shared/types.js";
import {
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import { chosenAccountRefusal } from "../../modules/accounts/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";
import { withCardBusy } from "./session-input.js";
import {
  accountModelList,
  setStreamModel,
  streamBusy,
  streamModelState,
} from "./stream-session.js";
import {
  accountLabel,
  canonicalAccountId,
  resolveLaunchAccount,
  type LaunchAccount,
} from "./claude-accounts.js";

export type MoveCause =
  | "update restart"
  | "switch"
  | "turn end"
  | "session action"
  | "automatic move"
  | "usage limit";

export const modelTools: {
  setStreamModel: typeof setStreamModel;
  streamBusy: typeof streamBusy;
  streamModelState: typeof streamModelState;
  accountModelList: typeof accountModelList;
} = {
  setStreamModel,
  streamBusy,
  streamModelState,
  accountModelList,
};

const modelNotes = new Map<string, string>();

function activeSession(card: Card): Session | undefined {
  return card.sessions?.find((s) => s.id === card.activeSessionId);
}

/** True when the session's own stream child takes the choice, not a terminal pane. */
function onStream(session: Session): boolean {
  return session.runtime === "stream" && session.tmuxSession == null;
}

/** The model list a child on the session's account reported, undefined when none ran on it. */
function accountList(
  session: Session | undefined,
): SessionModelState["options"] | undefined {
  return session && modelTools.accountModelList(sessionAccount(session));
}

const sessionAccount = (session: Session): string =>
  canonicalAccountId(session.claudeAccountId);

/** A partial composer choice overrides only the flags it sets. */
export function terminalLaunchModel(
  session: Session | undefined,
): Session["modelChoice"] {
  if (!session?.launchModel) return session?.modelChoice;
  return {
    model: session.modelChoice?.model ?? session.launchModel.model,
    effort: session.modelChoice?.effort ?? session.launchModel.effort,
  };
}

/**
 * Keep a terminal selection for the next launch.
 *
 * @remarks An unknown or ambiguous label leaves the stored flags in place.
 * Dispatch cannot see changes made after the last pane read.
 */
export async function rememberTerminalModel(
  cardId: string,
  session: Session,
  pane: string,
) {
  const seen = statusModel(footer(pane, 8));
  if (!seen) return;
  const matches = (
    accountList(session) ?? getProvider(DEFAULT_PROVIDER_ID).models()
  ).filter(
    (option) => option.label === seen.model,
  );
  if (matches.length !== 1) return;
  const model = matches[0].value;
  const choice = session.modelChoice;
  if (
    choice &&
    (choice.model !== model ||
      (seen.effort !== undefined && choice.effort !== seen.effort))
  ) {
    await store.setSessionModelChoice(cardId, session.id, {
      model,
      ...(seen.effort !== undefined && { effort: seen.effort }),
    });
  }
  const effort = seen.effort ?? session.launchModel?.effort;
  if (
    model !== session.launchModel?.model ||
    effort !== session.launchModel?.effort
  )
    await store.setSessionLaunchModel(cardId, session.id, { model, effort });
}

/**
 * The model state the composer shows for the card's active session.
 *
 * @remarks The options are the list the live stream child reported, else the list a child on the
 * session's account reported, else the Settings list. A terminal session falls back to the flags it
 * launched with, read before the status-line meter, whose value is a display name and not a model
 * id.
 */
export function sessionModelState(card: Card): SessionModelState {
  const session = activeSession(card);
  const flags = terminalLaunchModel(session);
  const stored = {
    model: flags?.model ?? session?.model ?? null,
    effort: flags?.effort ?? null,
  };
  const note = session && modelNotes.get(session.id);
  const noted = note === undefined ? {} : { note };
  if (session && onStream(session)) {
    return {
      ...streamSessionModelState(session.id, stored, accountList(session)),
      ...noted,
    };
  }
  const known = accountList(session);
  return {
    ...stored,
    options: known ?? getProvider(DEFAULT_PROVIDER_ID).models(),
    source: known ? "cli" : "settings",
    busy:
      session?.state === "working" &&
      session.tmuxSession != null &&
      card.sessionLost !== true,
    ...noted,
  };
}

/**
 * The model state of a stream session: what its live child reported, else the stored choice.
 *
 * @remarks The options are the list the live child reported, else `known` (the list of the
 * session's account), else the Settings list.
 */
export function streamSessionModelState(
  sessionId: string,
  stored: Pick<SessionModelState, "model" | "effort">,
  known?: SessionModelState["options"],
): SessionModelState {
  const live = modelTools.streamModelState(sessionId);
  const options = live?.models ?? known;
  return {
    model: live?.model ?? stored.model,
    effort: live?.effort ?? stored.effort,
    options: options ?? getProvider(DEFAULT_PROVIDER_ID).models(),
    source: options ? "cli" : "settings",
    busy: modelTools.streamBusy(sessionId),
  };
}

/**
 * Clear the stored model of a session that now runs on `accountId` when that account does not offer
 * it, and keep a note for the composer.
 *
 * @remarks The effort stays. An account no child has run on since the service started has no known
 * list, so the choice is kept and the CLI decides. The stored model is cleared before a relaunch
 * builds its argv, so no `--model` flag of the old account goes out.
 */
export async function dropUnofferedModel(
  cardId: string,
  sessionId: string,
  accountId: string,
  accountName: string,
): Promise<void> {
  modelNotes.delete(sessionId);
  const session = store
    .getCard(cardId)
    ?.sessions?.find((s) => s.id === sessionId);
  const model = session?.modelChoice?.model ?? session?.launchModel?.model;
  if (!session) return;
  const note = unofferedModelNote(
    model,
    accountId,
    accountName,
    accountList(session),
  );
  if (note === undefined) return;
  if (session.modelChoice?.model !== undefined) {
    await store.setSessionModelChoice(cardId, sessionId, { model: undefined });
  }
  if (session.launchModel?.model === model) {
    await store.setSessionLaunchModel(cardId, sessionId, {
      ...session.launchModel,
      model: undefined,
    });
  }
  modelNotes.set(sessionId, note);
}

/** An unknown model list leaves the decision to the CLI. */
export function modelUnavailable(
  accountId: string,
  model: string | undefined,
): boolean {
  if (model === undefined) return false;
  const offered = modelTools.accountModelList(canonicalAccountId(accountId));
  return offered !== undefined && !offered.some((o) => o.value === model);
}

/**
 * The composer note for a model that `accountId` does not offer, or undefined when it offers the
 * model, no model is set or no child has run on the account yet.
 */
export function unofferedModelNote(
  model: string | undefined,
  accountId: string,
  accountName: string,
  known?: SessionModelState["options"],
): string | undefined {
  if (model === undefined || !modelUnavailable(accountId, model))
    return undefined;
  const label =
    [...(known ?? []), ...getProvider(DEFAULT_PROVIDER_ID).models()].find(
      (o) => o.value === model,
    )?.label ?? model;
  return `${label} is not on ${accountName}. This session uses the default model of the account.`;
}

/**
 * Put a session on `toId`: drop a model the account lacks, store the account, and record one
 * `account_moved` event.
 *
 * @remarks The store updates the session in place, so the old account is read first. A restart of
 * a stale session on its own account is no change, so it records no event. `free` is checked
 * again after each await and right before the write; a false answer writes nothing and returns
 * false.
 */
export async function setMovedAccount(
  cardId: string,
  session: Session,
  toId: string,
  cause: MoveCause,
  free: () => boolean = () => true,
  copied = false,
): Promise<boolean> {
  const fromId = session.claudeAccountId;
  const changed = canonicalAccountId(fromId) !== canonicalAccountId(toId);
  const to = await accountLabel(toId);
  const from = await accountLabel(fromId ?? DEFAULT_CLAUDE_ACCOUNT_ID);
  if (!free()) return false;
  if (changed) await dropUnofferedModel(cardId, session.id, toId, to);
  if (!free()) return false;
  await store.setSessionAccount(cardId, session.id, toId);
  if (!changed) return true;
  await store.recordAccountEvent(
    "account_moved",
    `${from} to ${to}, ${cause}${copied ? ", session copied to " + to : ""}`,
    cardId,
  );
  return true;
}

/**
 * The launch data of an account a session can move to, or null when Claude cannot run on it.
 *
 * @remarks With `restart` the session stays on its own account after a new login, so a chain state
 * that still reads signed out does not refuse it.
 */
export async function movableAccount(
  accountId: string,
  restart = false,
): Promise<LaunchAccount | null> {
  if (!restart && (await chosenAccountRefusal(accountId)) !== null) return null;
  return resolveLaunchAccount(accountId).catch(() => null);
}

/**
 * Put a session on its queued account before a launch, and return the account id to launch on.
 *
 * @remarks It takes no card lock, because most launches already hold the lock or the start flag. A
 * queued account that can no longer run is dropped, and a newer pick made meanwhile stays queued.
 */
export async function applyPendingAtLaunch(
  cardId: string,
  sessionId: string,
): Promise<string> {
  const read = () =>
    store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId);
  const session = read();
  if (session?.terminalMove)
    await store.setTerminalMove(cardId, sessionId, undefined);
  const pending = session?.pendingClaudeAccountId;
  if (session !== undefined && pending !== undefined) {
    const account = await movableAccount(pending);
    if (account !== null) {
      await setMovedAccount(cardId, session, account.id, "turn end");
    }
    if (read()?.pendingClaudeAccountId === pending) {
      await store.setPendingAccount(cardId, sessionId, undefined);
    }
  }
  return read()?.claudeAccountId ?? DEFAULT_CLAUDE_ACCOUNT_ID;
}

/** Keep or clear the composer note of a stream session that no card owns, such as a review chat. */
export function setModelNote(
  sessionId: string,
  note: string | undefined,
): void {
  if (note === undefined) modelNotes.delete(sessionId);
  else modelNotes.set(sessionId, note);
}

/** The composer note of a session, or undefined when it has none. */
export function modelNote(sessionId: string): string | undefined {
  return modelNotes.get(sessionId);
}

/** Throw `invalid-model` when the choice names a model the state does not offer. */
export function assertOffered(
  state: SessionModelState,
  choice: SessionModelChoice,
): void {
  if (
    choice.model !== undefined &&
    !state.options.some((o) => o.value === choice.model)
  ) {
    throw new ValidationError("invalid-model");
  }
}

/** Apply a choice to a stream session that a card does not own, such as a review chat. */
export async function setOwnerStreamModel(
  ownerId: string,
  sessionId: string,
  state: SessionModelState,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  assertOffered(state, choice);
  return withCardBusy(ownerId, async () => {
    await modelTools.setStreamModel(ownerId, sessionId, choice);
    return "applied" as const;
  });
}

/** Throw the typed 409 when a terminal session must not take a choice now. */
function assertTerminalAccepts(card: Card, session: Session): void {
  if (!session.tmuxSession) throw new ConflictError("no-live-session");
  if (session.state === "working") throw new ConflictError("turn-running");
  if (session.state !== undefined && KEYLESS_STATES.has(session.state)) {
    throw new ConflictError("session-state-refused", {
      reason: `session is at ${session.state}`,
    });
  }
}

/**
 * Store a choice for a terminal session; the launch passes it as CLI flags on the next start or resume.
 *
 * @remarks The CLI saves a typed `/model` or `/effort` as the account default for every new
 * session, so neither is typed.
 */
async function switchTerminal(
  card: Card,
  session: Session,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  await store.setSessionModelChoice(card.id, session.id, choice);
  return "saved";
}

/**
 * Apply a model or effort choice to the card's active session and persist it.
 *
 * @remarks A stream session answers `applied`: written to the live child, or kept for its next
 * spawn. A terminal session answers `saved`: the choice applies when the session restarts.
 */
export async function setSessionModel(
  card: Card,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  const session = activeSession(card);
  if (!session) throw new ConflictError("no-live-session");
  assertOffered(sessionModelState(card), choice);
  if (card.paused) {
    throw new ConflictError("session-state-refused", {
      reason: "session is paused",
    });
  }
  return withCardBusy(card.id, async () => {
    if (onStream(session)) {
      if (card.sessionLost === true) throw new ConflictError("no-live-session");
      await modelTools.setStreamModel(card.id, session.id, choice);
      modelNotes.delete(session.id);
      return "applied";
    }
    assertTerminalAccepts(card, session);
    const result = await switchTerminal(card, session, choice);
    modelNotes.delete(session.id);
    return result;
  });
}
