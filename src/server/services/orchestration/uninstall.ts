import fs from "node:fs";
import path from "node:path";
import { killSession, listSessions } from "../../shared/tmux/index.js";
import { findDspTtydOrphans, killTtydPids } from "../../adapters/ttyd.js";
import {
  BACKUP_SLOTS,
  BOARD_DB_PATH,
  readWorkspaceRegistry,
} from "../../store/board-db.js";
import {
  CONFIG_PATH,
  DISPATCH_DIR,
  HOOK_SCRIPT_PATH,
  HOOK_SETTINGS_PATH,
  hookSettingsPath,
  PTY_SHIM_PATH,
  QUESTION_HOOK_SCRIPT_PATH,
  SERVICE_LABEL,
  SERVICE_PLIST_PATH,
  VAULT_DIR,
  VAULT_GUARD_PATH,
  VAULT_METADATA_PATH,
  VAULT_RUN_PATH,
  VAULT_SCHEMA_PATH,
  VAULT_VALUES_PATH,
} from "../../shared/config/index.js";
import { CROSS_SESSION_INBOUND_VALUES } from "../../../shared/types.js";
import { worktreePath } from "../domain/workspace-paths.js";
import { run } from "../../shared/exec/index.js";
import { continueSession } from "./pause-card.js";

export interface UninstallPlan {
  remove: string[];
  stop: { sessions: string[]; ttydPids: number[]; service: boolean };
  keep: {
    config: string | null;
    vault: string | null;
    boardData: string[];
    playbooks: string | null;
    sessions: string[];
    worktrees: string[];
  };
}

export interface UninstallOutcome {
  plan: UninstallPlan;
  removed: string[];
  failed: { path: string; reason: string }[];
  stopped: { sessions: number; ttyd: number };
}

const PACKAGE_NOTE =
  `The dispatch package itself is left installed. A running process cannot delete itself.\n` +
  `  Remove it with:  npm uninstall -g @theyashgupta/dispatch\n` +
  `  Or, if you ran it via npx, clear the npx cache.\n`;

function boardDataPaths(): string[] {
  const slots = Array.from(
    { length: BACKUP_SLOTS },
    (_, i) => `${BOARD_DB_PATH}.bak.${i + 1}`,
  );
  return [BOARD_DB_PATH, ...slots].filter((p) => fs.existsSync(p));
}

/**
 * The WAL/SHM sidecars, swept only alongside a purge of the primary.
 *
 * @remarks Leaving them behind once board.db is gone would strand a WAL that could poison a later
 * fresh database.
 */
function boardSidecarPaths(): string[] {
  return [`${BOARD_DB_PATH}-wal`, `${BOARD_DB_PATH}-shm`].filter((p) =>
    fs.existsSync(p),
  );
}

/**
 * `repos[].path` is the SOURCE repo, never the worktree.
 *
 * @remarks Listing the raw repo path here would point the user at their primary checkout
 * instead.
 */
function scanWorktrees(): string[] {
  const out = new Set<string>();
  for (const { workspacePath, repoPaths } of readWorkspaceRegistry()) {
    if (repoPaths.length === 0) {
      out.add(workspacePath);
      continue;
    }
    for (const repoPath of repoPaths) {
      out.add(worktreePath(workspacePath, repoPath));
    }
  }
  return [...out].sort();
}

/** Build the uninstall plan with a PURELY READ-ONLY probe. See docs/adr/uninstall-scope.md. */
export async function scanFootprint(opts: {
  purge: boolean;
}): Promise<UninstallPlan> {
  const servicePlistExists = fs.existsSync(SERVICE_PLIST_PATH);
  const regenerables = [
    HOOK_SCRIPT_PATH,
    QUESTION_HOOK_SCRIPT_PATH,
    HOOK_SETTINGS_PATH,
    ...CROSS_SESSION_INBOUND_VALUES.map((v) => hookSettingsPath(v)),
    ...CROSS_SESSION_INBOUND_VALUES.map((v) =>
      path.join(DISPATCH_DIR, `hook-settings-${v}-orchestrator.json`),
    ),
    PTY_SHIM_PATH,
    VAULT_RUN_PATH,
    VAULT_GUARD_PATH,
    ...(servicePlistExists ? [SERVICE_PLIST_PATH] : []),
  ].filter((p) => fs.existsSync(p));
  const boardData = boardDataPaths();
  const playbooks = path.join(DISPATCH_DIR, "playbooks");
  const sessions = [...(await listSessions())]
    .filter((s) => s.startsWith("dsp-"))
    .sort();
  const configExists = fs.existsSync(CONFIG_PATH);
  const vaultDirExists = fs.existsSync(VAULT_DIR);

  return {
    remove: opts.purge
      ? [
          ...regenerables,
          ...(configExists ? [CONFIG_PATH] : []),
          ...(vaultDirExists
            ? [VAULT_METADATA_PATH, VAULT_VALUES_PATH, VAULT_SCHEMA_PATH]
            : []),
          ...boardData,
          ...boardSidecarPaths(),
        ]
      : regenerables,
    stop: {
      sessions: opts.purge ? sessions : [],
      ttydPids: opts.purge ? await findDspTtydOrphans() : [],
      service: servicePlistExists && process.platform === "darwin",
    },
    keep: {
      config: !opts.purge && configExists ? CONFIG_PATH : null,
      vault: !opts.purge && vaultDirExists ? VAULT_DIR : null,
      boardData: opts.purge ? [] : boardData,
      playbooks: fs.existsSync(playbooks) ? playbooks : null,
      sessions: opts.purge ? [] : sessions,
      worktrees: scanWorktrees(),
    },
  };
}

/**
 * The ttyd caveat is printed WITH the count, before the `[y/N]` prompt.
 *
 * @remarks The ttyd match is a process fingerprint that cannot be narrowed to dispatch (ttyd
 * strips the `=dsp-<session>` target from its own process line), so an unrelated `ttyd … tmux
 * attach` on this machine would otherwise be stopped without ever appearing in the plan the user
 * approved.
 */
export function renderPlan(plan: UninstallPlan): string {
  const lines: string[] = [];

  if (plan.remove.length > 0) {
    lines.push("Remove:");
    for (const p of plan.remove) lines.push(`  ${p}`);
    lines.push("");
  }

  const ttydCount = plan.stop.ttydPids.length;
  if (plan.stop.sessions.length > 0 || ttydCount > 0 || plan.stop.service) {
    lines.push("Stop:");
    for (const s of plan.stop.sessions) lines.push(`  tmux session ${s}`);
    if (ttydCount > 0) {
      lines.push(
        `  ${ttydCount} ttyd terminal process(es)`,
        `    Matched by process fingerprint, not by dispatch ownership, this`,
        `    includes ANY "ttyd … tmux attach" process on this machine, even one`,
        `    dispatch did not start.`,
      );
    }
    if (plan.stop.service) {
      lines.push(`  launchd service ${SERVICE_LABEL}`);
    }
    lines.push("");
  }

  const keepLines: string[] = [];
  if (plan.keep.config) {
    keepLines.push(
      `  ${plan.keep.config}  (your settings and launch args, pass --purge to delete)`,
    );
  }
  if (plan.keep.vault) {
    keepLines.push(
      `  ${plan.keep.vault}  (your vault keys, pass --purge to delete)`,
    );
  }
  for (const p of plan.keep.boardData) {
    keepLines.push(`  ${p}  (board data, pass --purge to delete)`);
  }
  if (plan.keep.playbooks) {
    keepLines.push(
      `  ${plan.keep.playbooks}  (your playbooks, kept even with --purge)`,
    );
  }
  for (const s of plan.keep.sessions) {
    keepLines.push(`  tmux session ${s}  (left running, pass --purge to stop)`);
  }
  if (plan.keep.worktrees.length > 0) {
    keepLines.push("  Git worktrees are never deleted. Remove them yourself:");
    for (const w of plan.keep.worktrees) {
      keepLines.push(`    git worktree remove ${w}`);
    }
  }
  if (keepLines.length > 0) {
    lines.push("Keep:", ...keepLines, "");
  }

  if (plan.remove.length === 0 && !hasStopWork(plan)) {
    lines.push(
      keepLines.length > 0
        ? "Nothing left to stop or remove. Only the kept paths above remain."
        : "Nothing to stop or remove. Dispatch's footprint is gone.",
      "",
    );
  }

  lines.push(PACKAGE_NOTE);
  return lines.join("\n");
}

function hasStopWork(plan: UninstallPlan): boolean {
  return (
    plan.stop.sessions.length > 0 ||
    plan.stop.ttydPids.length > 0 ||
    plan.stop.service
  );
}

/** Execute an already-scanned plan in the locked order. See docs/adr/uninstall-scope.md. */
export async function runUninstall(
  plan: UninstallPlan,
): Promise<UninstallOutcome> {
  const stoppedTtyd = killTtydPids(plan.stop.ttydPids);
  let stoppedSessions = 0;
  for (const session of plan.stop.sessions) {
    await continueSession(session);
    if (await killSession(`=${session}`)) stoppedSessions++;
  }
  if (plan.stop.service) {
    try {
      await run("launchctl", [
        "bootout",
        `gui/${process.getuid?.()}/${SERVICE_LABEL}`,
      ]);
    } catch {}
  }

  const removed: string[] = [];
  const failed: { path: string; reason: string }[] = [];
  for (const target of plan.remove) {
    try {
      fs.rmSync(target);
      removed.push(target);
    } catch (err) {
      const { code, message } = err as NodeJS.ErrnoException;
      if (code === "ENOENT") continue;
      failed.push({ path: target, reason: code ?? message });
    }
  }

  const purgingVault = plan.remove.includes(VAULT_METADATA_PATH);
  if (purgingVault && fs.existsSync(VAULT_DIR)) {
    try {
      if (fs.readdirSync(VAULT_DIR).length === 0) {
        fs.rmdirSync(VAULT_DIR);
        removed.push(VAULT_DIR);
      }
    } catch (err) {
      const { code, message } = err as NodeJS.ErrnoException;
      if (code !== "ENOENT") {
        failed.push({ path: VAULT_DIR, reason: code ?? message });
      }
    }
  }

  return {
    plan: {
      ...plan,
      remove: [],
      stop: { sessions: [], ttydPids: [], service: false },
    },
    removed,
    failed,
    stopped: { sessions: stoppedSessions, ttyd: stoppedTtyd },
  };
}
