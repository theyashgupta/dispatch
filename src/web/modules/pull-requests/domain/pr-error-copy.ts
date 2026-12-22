import { withSsoUrl } from "../../../../shared/connection-status.js";
import type { SourceConnection } from "../../../../shared/types.js";

const PR_ERROR_COPY: Record<string, string> = {
  rejected: "GitHub rejected the token. Reconnect GitHub in Settings.",
  "no-credential": "GitHub is not connected. Connect it in Settings.",
  "not-found": "GitHub could not find this pull request.",
  "no-workspace": "No board repository matches this pull request.",
  "sso-required":
    "GitHub needs you to authorize the token for this organization's SAML single sign-on.",
  "rate-limited": "GitHub's rate limit was reached. Try again in a minute.",
  refused: "GitHub refused the request.",
  unreachable: "Couldn't reach GitHub. Check your connection and try again.",
};

/**
 * Turn a pull request failure into the sentence the page shows.
 *
 * @remarks An unknown code, including an inherited key like "constructor", reads as unreachable. A single sign-on link replaces the GitHub message. Otherwise the GitHub message is appended to the code's sentence.
 */
export function prFailureText(
  error: string,
  message?: string,
  ssoUrl?: string,
): string {
  const base = Object.hasOwn(PR_ERROR_COPY, error)
    ? PR_ERROR_COPY[error]
    : PR_ERROR_COPY.unreachable;
  if (ssoUrl) return withSsoUrl(base, ssoUrl);
  return message ? `${base} GitHub said: ${message}` : base;
}

const REVIEW_ERROR_COPY: Record<string, string> = {
  "nothing-to-re-review":
    "Nothing to re-review. No new commits or comments need a check.",
  "head-moved":
    "The author pushed new commits. Re-review to check your comments, then approve.",
  "pr-not-open": "The pull request is no longer open.",
  "approve-blocked":
    "Check the remaining threads and blockers before you approve.",
  "stale-run": "A newer run exists. Reload the review.",
  "no-thread-to-reply": "A review body item cannot receive a reply.",
  "playbook-needed": "Choose a playbook to run a full review.",
  "invalid review":
    "Dispatch refused the request. Check the values and try again.",
  "invalid-pull-request":
    "Dispatch refused the request. Check the values and try again.",
  "unknown-playbook": "This playbook is not available. Pick another one.",
  "playbook-case":
    "This playbook does not fit this pull request. Pick another one.",
  "unknown-run":
    "This review changed since the page loaded. Reload the page and try again.",
  "unknown-finding":
    "This review changed since the page loaded. Reload the page and try again.",
  "dismissed-finding":
    "A dismissed finding cannot be posted. Reload the page and try again.",
  "empty-review": "Nothing to post. Keep a finding or choose Approve.",
  "no-stream-session":
    "This review runs in a terminal session. Run it again to continue in the chat.",
  refused: "GitHub refused the request.",
  "not-mergeable": "GitHub refused the merge.",
  "merge-refused": "GitHub refused the merge.",
  "clone-choice-needed":
    "Several folders hold this repository. Select the workspace folder to review in.",
  "no-local-clone":
    "No workspace folder holds this repository. Select or add the folder that holds it.",
  "unknown-clone":
    "Dispatch no longer finds this repository in the workspace folder. Select the folder again.",
  "unknown-extra-repo":
    "A ticked repository is not in a workspace folder. Select the folder again.",
};

const GITHUB_REFUSALS = new Set(["refused", "not-mergeable", "merge-refused"]);

/**
 * Turn a failed review action into the sentence the page shows.
 *
 * @remarks The review routes answer a readable message (head moved, PR not open), so it wins over the code. A GitHub refusal carries GitHub's own words, so its sentence comes first. A code without a message never shows raw: it maps to its sentence, else to a plain retry line.
 */
export function reviewFailureText(failure: {
  error: string;
  message?: string;
}): string {
  if (failure.message && GITHUB_REFUSALS.has(failure.error))
    return `${REVIEW_ERROR_COPY[failure.error]} GitHub said: ${failure.message}`;
  if (failure.message) return failure.message;
  if (Object.hasOwn(REVIEW_ERROR_COPY, failure.error))
    return REVIEW_ERROR_COPY[failure.error];
  if (Object.hasOwn(PR_ERROR_COPY, failure.error))
    return PR_ERROR_COPY[failure.error];
  return "The review action failed. Try again.";
}

/**
 * The notice the list shows while GitHub is on for the board but its token does not work.
 *
 * @remarks The board keeps its last rows when a GitHub poll fails, so without this the list reads as up to date. A connection that is still loading shows no notice.
 */
export function githubConnectionNotice(
  enabled: boolean,
  connection: SourceConnection | undefined,
): string | null {
  if (!enabled || connection === undefined || connection.connected) return null;
  return prFailureText(
    connection.error ?? "no-credential",
    undefined,
    connection.ssoUrl,
  );
}
