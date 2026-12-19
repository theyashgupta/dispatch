import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RunClaudeButton } from "./RunClaudeButton.js";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";

function renderRun(
  agentLabel?: string,
  iconOnly = false,
  state?: Card["state"],
) {
  const card: Card = {
    id: "c",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "c",
    identifier: "LOCAL-1",
    title: "Card",
    description: null,
    priority: 0,
    column: "in_progress",
    updatedAt: "",
    state,
    activeSessionId: "s",
    sessions: [{ id: "s", createdAt: "", updatedAt: "", agentLabel }],
  };
  return renderToStaticMarkup(
    createElement(RunClaudeButton, {
      card,
      iconOnly,
      onRunClaude: () => undefined,
    }),
  );
}
test("The run button names Claude", () => {
  assert.ok(renderRun("Claude").includes("Run Claude</button>"));
  const icon = renderRun("Claude", true);
  assert.ok(icon.includes('aria-label="Run Claude"'));
  assert.ok(icon.includes('title="Run Claude"'));
  assert.ok(
    renderRun("Claude", true, "working").includes(
      'aria-label="Run Claude. Claude is working in this session"',
    ),
  );
});

test("The run button uses the session label", () => {
  assert.ok(renderRun("Helper").includes("Run Helper</button>"));
  const icon = renderRun("Helper", true);
  assert.ok(icon.includes('aria-label="Run Helper"'));
  assert.ok(icon.includes('title="Run Helper"'));
  assert.ok(
    renderRun("Helper", true, "working").includes(
      'aria-label="Run Helper. Helper is working in this session"',
    ),
  );
});

test("The run button uses Claude for a session with no label", () => {
  assert.ok(renderRun().includes("Run Claude</button>"));
  assert.ok(renderRun(undefined, true).includes('title="Run Claude"'));
});
