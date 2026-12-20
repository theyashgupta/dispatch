import { existsSync } from "node:fs";
import { run } from "../exec/index.js";
import type { PrInfo, ProbeFailureCategory } from "../../../shared/types.js";

interface GhCheckRun {
  status?: string;
  conclusion?: string;
  state?: string;
}

const PASSING_CONCLUSIONS = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);

const LEGACY_PASSING_STATES = new Set(["SUCCESS"]);

const LEGACY_PENDING_STATES = new Set(["PENDING", "EXPECTED"]);

interface GhPrResult {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  isDraft: boolean;
  statusCheckRollup: GhCheckRun[] | null;
}

const loggedCategories = new Set<string>();

export type PrProbeResult =
  | { ok: true; prs: PrInfo[] }
  | { ok: false; category: ProbeFailureCategory };

/**
 * Narrow `gh`'s own `state` token, reading anything unrecognised as `open`.
 *
 * @remarks A bare cast asserted rather than validated, so an unknown token flowed all the way to
 * `pr-style.ts`, which falls through to the GREEN open branch (a false green, plus a `NaN` sort
 * comparison from a rank lookup that returned undefined).
 */
function stateOf(raw: string): PrInfo["state"] {
  const s = raw.toLowerCase();
  return s === "merged" || s === "closed" ? s : "open";
}

/** Reduce a `statusCheckRollup` into the badge's single CI verdict. See docs/adr/pr-probes.md. */
function rollupOf(checks: GhCheckRun[]): "pass" | "fail" | "pending" | null {
  if (checks.length === 0) return null;
  const legacy = (c: GhCheckRun) => c.state != null;
  if (
    checks.some((c) =>
      legacy(c)
        ? !LEGACY_PASSING_STATES.has(c.state ?? "") &&
          !LEGACY_PENDING_STATES.has(c.state ?? "")
        : c.status === "COMPLETED" &&
          !PASSING_CONCLUSIONS.has(c.conclusion ?? ""),
    )
  ) {
    return "fail";
  }
  if (
    checks.some((c) =>
      legacy(c)
        ? LEGACY_PENDING_STATES.has(c.state ?? "")
        : c.status !== "COMPLETED",
    )
  ) {
    return "pending";
  }
  return "pass";
}

/**
 * The PR(s) `gh pr list` reports for `branch` in `repoPath`. See docs/adr/pr-probes.md.
 *
 * @remarks T-98-01: a folder basename is passed rather than `repoPath` so no absolute path can reach the
 * wire.
 */
export async function listPrsForBranch(
  repoPath: string,
  branch: string,
  repo: string,
): Promise<PrProbeResult> {
  try {
    const { stdout } = await run(
      "gh",
      [
        "pr",
        "list",
        "--head",
        branch,
        "--state",
        "all",
        "--limit",
        "20",
        "--json",
        "number,url,state,isDraft,statusCheckRollup,title",
      ],
      { cwd: repoPath, timeout: 8000 },
    );
    const raw = JSON.parse(stdout) as GhPrResult[];
    return {
      ok: true,
      prs: raw.map((pr) => ({
        number: pr.number,
        url: pr.url,
        title: pr.title,
        state: stateOf(pr.state),
        isDraft: pr.isDraft,
        ci: rollupOf(pr.statusCheckRollup ?? []),
        repo,
      })),
    };
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    const stderr = (err as { stderr?: string }).stderr ?? "";
    const category: ProbeFailureCategory =
      typeof code === "string"
        ? existsSync(repoPath)
          ? "gh unavailable"
          : "repo path missing"
        : stderr.includes("API rate limit exceeded") ||
            stderr.includes("secondary rate limit")
          ? "gh rate limited"
          : stderr.includes("HTTP 401") || stderr.includes("gh auth login")
            ? "gh not authenticated"
            : stderr.includes("Could not resolve to a Repository")
              ? "gh repo not accessible"
              : "gh pr list failed";
    if (!loggedCategories.has(category)) {
      loggedCategories.add(category);
      console.error(`[artifact-detect] ${category}`);
    }
    return { ok: false, category };
  }
}

const GH_TOKEN_TIMEOUT_MS = 5_000;

/**
 * Read the gh CLI login token, or null when gh is missing, logged out or prints nothing.
 *
 * @remarks Failures are swallowed without a log because gh's stderr or an exec error could echo
 * the token.
 */
export async function readGhToken(): Promise<string | null> {
  try {
    const { stdout } = await run("gh", ["auth", "token"], {
      timeout: GH_TOKEN_TIMEOUT_MS,
      killEscalationMs: GH_TOKEN_TIMEOUT_MS,
    });
    const token = stdout.trim();
    return token === "" ? null : token;
  } catch {
    return null;
  }
}
