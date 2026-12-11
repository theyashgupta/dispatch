#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { firstTime } from "./session-marker.mjs";

const TIMING_SIGNAL = /\bTMUX_TMPDIR\b|\bnew-session\b|\bperformance\.now\(/;
const VISUAL_SIGNAL = /\btest:visual:update\b|--update-snapshots\b/;
const NOTES = {
  "timing-test":
    "A test that starts real tmux or asserts real elapsed time goes in TIMING_FILES in scripts/run-tests.mjs. See the write-tests skill.",
  "visual-baseline":
    "The Linux baselines come from a CI run. Do not commit a baseline that you rendered on macOS. Put a visual spec change on the stacked test/LOCAL-N-specs branch. See the write-tests skill.",
};

/**
 * Return the key of the reminder that one tool call needs, or null.
 *
 * @remarks
 * Only the text that the call adds is read, so an edit near an old tmux call gives no note. A test file that `TIMING_FILES` already lists gives no note.
 */
function reminderKey(payload, projectDir) {
  const input = payload?.tool_input ?? {};
  if (payload?.tool_name === "Bash") {
    return typeof input.command === "string" &&
      VISUAL_SIGNAL.test(input.command)
      ? "visual-baseline"
      : null;
  }
  const filePath = input.file_path;
  if (typeof filePath !== "string" || !/\.test\.[cm]?[jt]s$/.test(filePath)) {
    return null;
  }
  const added = [
    input.content,
    input.new_string,
    ...(Array.isArray(input.edits) ? input.edits : []).map(
      (e) => e?.new_string,
    ),
  ]
    .filter((text) => typeof text === "string")
    .join("\n");
  if (!TIMING_SIGNAL.test(added)) return null;
  const rel = relative(projectDir, resolve(projectDir, filePath))
    .split(sep)
    .join("/");
  const listed = readFileSync(
    join(projectDir, "scripts", "run-tests.mjs"),
    "utf8",
  ).includes(`"${rel}"`);
  return listed ? null : "timing-test";
}

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const key = reminderKey(
    payload,
    process.env.CLAUDE_PROJECT_DIR || process.cwd(),
  );
  if (!key || !firstTime(payload.session_id, key)) process.exit(0);
  const output = {
    hookSpecificOutput: {
      hookEventName:
        payload.tool_name === "Bash" ? "PreToolUse" : "PostToolUse",
      additionalContext: NOTES[key],
    },
  };
  process.stdout.write(JSON.stringify(output), () => process.exit(0));
} catch {
  process.exit(0);
}
