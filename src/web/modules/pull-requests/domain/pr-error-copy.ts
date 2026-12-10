import { withSsoUrl } from "../../../../shared/connection-status.js";

const PR_ERROR_COPY: Record<string, string> = {
  rejected: "GitHub rejected the token. Reconnect GitHub in Settings.",
  "no-credential": "GitHub is not connected. Connect it in Settings.",
  "not-found": "GitHub could not find this pull request.",
  "no-workspace": "No board repository matches this pull request.",
  "sso-required":
    "GitHub needs you to authorize the token for this organization's SAML single sign-on.",
  "rate-limited": "GitHub's rate limit was reached. Try again in a minute.",
  unreachable: "Couldn't reach GitHub. Check your connection and try again.",
};

/**
 * Turn a pull request failure into the sentence the page shows.
 *
 * @remarks
 * An unknown code, including an inherited key like "constructor", reads as unreachable. A single
 * sign-on link replaces the GitHub message; otherwise the GitHub message is appended to the code's
 * sentence.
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
  "clone-choice-needed":
    "Several folders on this Mac hold this repository. Choose the local clone to review in.",
  "no-local-clone":
    "No folder on this Mac holds this repository. Connect a local clone first.",
  "unknown-clone":
    "Dispatch no longer lists this local clone. Choose the clone again.",
  "unknown-extra-repo":
    "An added repository is not in a workspace folder of this board. Pick the repositories again.",
  "clone-not-this-repository":
    "This folder holds a git repository with a different origin.",
  "not-a-repository": "This folder is not a git repository.",
};

/**
 * Turn a failed review action into the sentence the page shows.
 *
 * @remarks The review routes answer a readable message (head moved, PR not open), so it wins over the code.
 */
export function reviewFailureText(failure: {
  error: string;
  message?: string;
}): string {
  if (failure.message) return failure.message;
  if (failure.error === "unreachable") return PR_ERROR_COPY.unreachable;
  if (Object.hasOwn(REVIEW_ERROR_COPY, failure.error)) {
    return REVIEW_ERROR_COPY[failure.error];
  }
  return `The review action failed: ${failure.error}.`;
}
