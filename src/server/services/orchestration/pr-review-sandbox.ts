import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import { preSeedTrust } from "../../adapters/claude-trust.js";
import { readCredential } from "../../adapters/claude-usage.js";
import { run } from "../../adapters/exec.js";
import { gitCommonDir } from "../../adapters/git.js";
import { ConflictError } from "../domain/errors.js";
import { CLAUDE_HOME_DIR } from "../infra/paths.js";
import {
  SANDBOX_EXEC,
  sandboxArgv,
  type ReviewSandboxPaths,
} from "../domain/review-sandbox.js";
import { keychainServiceName } from "./claude-accounts.js";

const CONFIG_ENTRIES = [
  "settings.json",
  "CLAUDE.md",
  "agents",
  "skills",
  "commands",
  "hooks",
  "plugins",
  "output-styles",
  "statusline.sh",
];

const MIN_TOKEN_LIFE_MS = 30 * 60_000;

/** Throw a typed refusal unless macOS `sandbox-exec` is present, so a review never starts unsandboxed. */
export function assertSandboxAvailable(): void {
  if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) {
    throw new ConflictError("review-sandbox-unavailable", {
      message: `A review session runs only in the macOS sandbox, and ${SANDBOX_EXEC} is not on this machine.`,
    });
  }
}

/**
 * Read the OAuth access token of the review account from outside the sandbox.
 *
 * @remarks The session gets only the access token, never the refresh token, so a refresh inside the
 * sandbox cannot rotate the real login. The token does not renew, so one that expires soon, or whose expiry is unknown, is refused.
 */
export async function reviewLoginToken(
  configDir: string | undefined,
): Promise<string> {
  const credential = await readCredential(
    keychainServiceName(configDir),
    configDir ?? CLAUDE_HOME_DIR,
  );
  if (!credential) {
    throw new Error(
      "The review account has no Claude login. Log in again from Settings, Accounts.",
    );
  }
  const expires = credential.accessExpiresAt;
  if (expires === undefined || expires - Date.now() < MIN_TOKEN_LIFE_MS) {
    throw new Error(
      "The Claude login token of the review account expires in under 30 minutes or has no expiry. Start any Claude session on that account to renew it, then start the review again.",
    );
  }
  return credential.token;
}

/** Give the owner write access back on every real folder in `dir`, so a removal cannot be refused. */
async function makeRemovable(dir: string): Promise<void> {
  const stat = await fsp.lstat(dir).catch(() => null);
  if (stat === null || !stat.isDirectory()) return;
  await fsp.chmod(dir, 0o700);
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await makeRemovable(path.join(dir, entry.name));
  }
}

/**
 * Rebuild the private Claude config dir of a review with links to the account's settings and
 * tools, and answer the real paths the sandbox must let the session read.
 *
 * @remarks The session can write this dir, and the writes here follow links, so each launch
 * removes the whole dir first: a planted link at `.claude.json` or at a temp name of
 * `write-file-atomic` would aim the write at a home file. A real `projects` folder is kept, since
 * `--resume` reads the transcript there and Dispatch never writes in it. The `~/.claude` entries
 * are readable too because user settings name them, such as the status line.
 */
export async function prepareReviewConfig(input: {
  dir: string;
  sourceDir: string;
  worktree: string;
}): Promise<string[]> {
  const projects = path.join(input.dir, "projects");
  const kept = `${input.dir}.projects`;
  const keep = (await fsp.lstat(projects).catch(() => null))?.isDirectory();
  await makeRemovable(kept);
  await fsp.rm(kept, { recursive: true, force: true });
  if (keep === true) await fsp.rename(projects, kept);
  await makeRemovable(input.dir);
  await fsp.rm(input.dir, { recursive: true, force: true });
  await fsp.mkdir(path.join(input.dir, "tmp"), {
    recursive: true,
    mode: 0o700,
  });
  if (keep === true) await fsp.rename(kept, projects);
  const reads = new Set<string>();
  for (const name of CONFIG_ENTRIES) {
    for (const base of [input.sourceDir, CLAUDE_HOME_DIR]) {
      const real = await fsp.realpath(path.join(base, name)).catch(() => null);
      if (real !== null) reads.add(real);
    }
    if (fs.existsSync(path.join(input.sourceDir, name))) {
      await fsp.symlink(
        path.join(input.sourceDir, name),
        path.join(input.dir, name),
      );
    }
  }
  await writeFileAtomic(
    path.join(input.dir, ".claude.json"),
    JSON.stringify({ hasCompletedOnboarding: true }) + "\n",
    { mode: 0o600 },
  );
  await preSeedTrust(input.worktree, input.dir);
  return [...reads];
}

/**
 * Resolve the paths of the review sandbox profile; the sandbox matches real paths, not links.
 *
 * @remarks Each context worktree and its git common dir are read only, so the session reads the
 * other repository at its base branch and changes nothing there.
 */
export async function reviewSandboxPaths(input: {
  worktree: string;
  reviewDir: string;
  claudeConfigDir: string;
  claudePath: string;
  configReads: string[];
  contextWorktrees?: readonly string[];
  home?: string;
}): Promise<ReviewSandboxPaths> {
  const worktree = await fsp.realpath(input.worktree);
  const reviewDir = await fsp.realpath(input.reviewDir);
  const commonDir = await gitCommonDir(worktree);
  if (commonDir === null) {
    throw new Error(`The review worktree ${worktree} is not a git checkout.`);
  }
  const contextReads: string[] = [];
  for (const dir of input.contextWorktrees ?? []) {
    const real = await fsp.realpath(dir);
    contextReads.push(real);
    const contextCommonDir = await gitCommonDir(real);
    if (contextCommonDir !== null) contextReads.push(contextCommonDir);
  }
  return {
    home: await fsp.realpath(input.home ?? os.homedir()),
    worktree,
    readOnly: [
      commonDir,
      reviewDir,
      path.dirname(await fsp.realpath(input.claudePath)),
      ...input.configReads,
      ...contextReads,
    ],
    readWrite: [worktree, await fsp.realpath(input.claudeConfigDir)],
    runsDir: path.join(reviewDir, "runs"),
  };
}

/**
 * Wrap a review launch in the sandbox and add the Claude login token and a private temp dir to its
 * tmux env.
 *
 * @remarks The profile runs once on `/usr/bin/true` first, because a profile error ends the pane at
 * once and takes its message with it.
 */
export async function sandboxReviewLaunch(
  launch: { argv: string[]; env: Record<string, string> },
  input: {
    worktree: string;
    reviewDir: string;
    claudeConfigDir: string;
    claudePath: string;
    sourceConfigDir: string;
    token: string;
    contextWorktrees?: readonly string[];
    home?: string;
  },
): Promise<{ argv: string[]; env: Record<string, string> }> {
  const configReads = await prepareReviewConfig({
    dir: input.claudeConfigDir,
    sourceDir: input.sourceConfigDir,
    worktree: input.worktree,
  });
  const paths = await reviewSandboxPaths({ ...input, configReads });
  const argv = sandboxArgv(paths, launch.argv);
  await run(argv[0], [...argv.slice(1, 3), "/usr/bin/true"], {
    timeout: 10_000,
  });
  return {
    argv,
    env: {
      ...launch.env,
      CLAUDE_CODE_OAUTH_TOKEN: input.token,
      TMPDIR: path.join(input.claudeConfigDir, "tmp"),
      CLAUDE_CODE_TMPDIR: path.join(input.claudeConfigDir, "tmp"),
    },
  };
}
