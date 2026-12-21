import fsp from "node:fs/promises";
import path from "node:path";
import { run } from "../../shared/exec/index.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { managedClaudeEnv } from "../../services/orchestration/claude-accounts.js";
import { isWithinHome } from "../../services/orchestration/workspaces.js";

const MAX_FILE_BYTES = 100 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024;
const MAX_DEPTH = 6;
const SKIP_DIR_NAMES = new Set(["node_modules", ".git", "dist", "build"]);

export class SourceUnreadableError extends Error {}

interface IngestState {
  total: number;
  blocks: string[];
}

async function looksBinary(filePath: string): Promise<boolean> {
  const handle = await fsp.open(filePath, "r");
  try {
    const buf = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

async function ingestFile(filePath: string, state: IngestState): Promise<void> {
  if (state.total >= MAX_TOTAL_BYTES) return;
  const stat = await fsp.stat(filePath);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return;
  if (await looksBinary(filePath)) return;

  const content = await fsp.readFile(filePath, "utf8");
  if (state.total + content.length > MAX_TOTAL_BYTES) return;

  state.blocks.push(`===== Source: ${filePath} =====\n${content}\n`);
  state.total += content.length;
}

/** Recursively read a directory's files. See docs/adr/playbook-sources.md. */
async function ingestDir(
  dirPath: string,
  depth: number,
  state: IngestState,
): Promise<void> {
  if (depth > MAX_DEPTH || state.total >= MAX_TOTAL_BYTES) return;

  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (state.total >= MAX_TOTAL_BYTES) return;
    if (entry.name.startsWith(".") || SKIP_DIR_NAMES.has(entry.name)) continue;

    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      await ingestDir(full, depth + 1, state);
    } else if (entry.isFile()) {
      await ingestFile(full, state);
    }
  }
}

function buildPrompt(direction: string, sources: string): string {
  return `You are writing a "playbook" for Dispatch, a local kanban tool that launches Claude Code agent sessions on tickets. A playbook is a reusable markdown instruction block appended to the agent's kickoff prompt for a ticket.

Output rules (follow exactly):
- Output ONLY the playbook's markdown body. No preamble, no closing remarks, no code fence wrapping the whole output, no YAML front-matter, no "name:" line.
- Start the body with this exact section:

## Extra direction
{extra}

  The literal token {extra} must appear exactly once in your output; Dispatch splices per-ticket direction there.
- Never emit the literal text "DISPATCH_STATUS:" anywhere in your output.
- Write imperative, concrete instructions for a coding agent: scope, method, constraints, and explicit stop conditions. Prefer short sections under ## headings. Keep the whole body under roughly 60 lines.

What the user wants this playbook to do:
${direction}

Reference material (context only, extract the method and conventions, do not copy verbatim):
${sources}`;
}

/** Generate a playbook draft. See docs/adr/playbook-sources.md. */
export async function generatePlaybookDraft(input: {
  direction: string;
  sourcePaths: string[];
}): Promise<string> {
  const state: IngestState = { total: 0, blocks: [] };

  for (const sourcePath of input.sourcePaths) {
    const absPath = path.resolve(sourcePath);
    if (!(await isWithinHome(absPath))) {
      throw new SourceUnreadableError("source unreadable");
    }
    let stat;
    try {
      stat = await fsp.stat(sourcePath);
    } catch {
      throw new SourceUnreadableError("source unreadable");
    }
    if (stat.isDirectory()) {
      await ingestDir(sourcePath, 0, state);
    } else if (stat.isFile()) {
      await ingestFile(sourcePath, state);
    }
  }

  const sources =
    state.blocks.length > 0 ? state.blocks.join("") : "(none provided)";
  const prompt = buildPrompt(input.direction, sources);

  const claudePath = (await resolveBinaryPath("claude")) ?? "claude";
  const { stdout } = await run(
    claudePath,
    [
      "-p",
      prompt,
      "--output-format",
      "text",
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
    ],
    {
      cwd: DISPATCH_DIR,
      timeout: 150_000,
      maxBuffer: 10 * 1024 * 1024,
      env: managedClaudeEnv(),
    },
  );

  const draft = stdout.trim();
  if (draft === "") {
    throw new Error("empty generation output");
  }
  return draft;
}
