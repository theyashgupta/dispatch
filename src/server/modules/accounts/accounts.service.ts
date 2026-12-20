import fs from "node:fs";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../shared/types.js";
import {
  accountDir,
  accountLabel,
  canonicalAccountId,
  getActiveAccountId,
  readRegistry,
  REMOVED_ACCOUNT_MESSAGE,
} from "../../services/orchestration/claude-accounts.js";
import { ConflictError } from "../../shared/errors/index.js";
import { readChainState } from "../../services/orchestration/account-chain-state.js";
import {
  choiceRefusal,
  pickStartAccount,
  type ChoiceRefusal,
  type StartAccountPick,
} from "../../../shared/start-account.js";

async function knownIds(): Promise<Set<string>> {
  const ids = new Set((await readRegistry()).map((a) => a.id));
  ids.add(DEFAULT_CLAUDE_ACCOUNT_ID);
  return ids;
}

/** True when the id is `default` or an account in the registry. */
export async function isKnownAccount(id: string): Promise<boolean> {
  return (await knownIds()).has(id);
}

/**
 * The reason a start cannot run on the account the user chose, or null when it can.
 *
 * @remarks Reads the registry, the folder and the chain state only, so a check before the start
 * writes nothing and never calls the Claude CLI.
 */
export async function chosenAccountRefusal(
  id: string,
): Promise<ChoiceRefusal | null> {
  const canonical = canonicalAccountId(id);
  const home = canonical === DEFAULT_CLAUDE_ACCOUNT_ID;
  const known = home || (await knownIds()).has(canonical);
  const chain = await readChainState();
  return choiceRefusal({
    known,
    folder: home || (known && fs.existsSync(accountDir(canonical))),
    chainState: chain.accounts[canonical]?.state,
  });
}

/**
 * The typed 409 for an account a session cannot run on; the message names the account.
 *
 * @remarks A launch refuses a removed account that the session already stored, so its copy points to
 * the composer; a pick of an unknown account gets the plain copy.
 */
async function accountRefusal(
  accountId: string,
  refusal: ChoiceRefusal,
  stored: boolean,
): Promise<ConflictError> {
  if (refusal === "account-unknown") {
    return new ConflictError(refusal, {
      message: stored
        ? REMOVED_ACCOUNT_MESSAGE
        : "Dispatch no longer knows this account. Pick another account.",
    });
  }
  const name = await accountLabel(canonicalAccountId(accountId));
  return new ConflictError(refusal, {
    message:
      refusal === "account-signed-out"
        ? `${name} is signed out. Sign in again in Settings, Accounts, or pick another account.`
        : `The folder of ${name} is missing. Sign in again in Settings, Accounts, or pick another account.`,
  });
}

/** Throw the typed 409 of {@link accountRefusal} when a session cannot run on the account. */
export async function assertUsableAccount(
  accountId: string,
  stored = false,
): Promise<void> {
  const refusal = await chosenAccountRefusal(accountId);
  if (refusal !== null) throw await accountRefusal(accountId, refusal, stored);
}

/**
 * The account a start uses when the user chose none, by the precedence of `pickStartAccount`.
 *
 * @remarks A candidate passes the same check as a chosen account, so a restart never lands on a
 * removed, folderless or signed-out account.
 */
export async function startAccountFor(input: {
  sessionAccount: string | undefined;
  boardDefault: string | null;
}): Promise<StartAccountPick> {
  const usable = new Set<string>();
  for (const id of [input.sessionAccount, input.boardDefault]) {
    if (id != null && (await chosenAccountRefusal(id)) === null) usable.add(id);
  }
  return pickStartAccount({
    ...input,
    active: getActiveAccountId(),
    isUsable: (id) => usable.has(id),
  });
}
