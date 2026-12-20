import type { ProbeFailureCategory } from "../../../shared/types.js";

/**
 * The "could not check" PR copy.
 *
 * @remarks `partial` means surviving PR data shows next to this state (one repo answered, another failed). The switch has no `default` arm on purpose: a widened `ProbeFailureCategory` then fails `tsc` here.
 */
export function unknownProbeCopy(
  category: ProbeFailureCategory,
  partial = false,
): { label: string; detail: string } {
  const label = partial ? "PR check incomplete" : "PR unknown";
  switch (category) {
    case "gh not authenticated":
      return {
        label,
        detail: "Could not check: not authenticated for this repo",
      };
    case "gh repo not accessible":
      return {
        label,
        detail:
          "Could not check: this repo is not visible to the signed-in gh account, or the remote no longer exists",
      };
    case "gh rate limited":
      return {
        label,
        detail: "Could not check, GitHub rate-limited the gh CLI",
      };
    case "gh unavailable":
      return { label, detail: "Could not check: gh CLI not available" };
    case "repo path missing":
      return {
        label,
        detail: "Could not check: this card's repo folder no longer exists",
      };
    case "gh pr list failed":
      return { label, detail: "Could not check: gh lookup failed" };
  }
}
