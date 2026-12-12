import assert from "node:assert/strict";
import { test } from "node:test";
import { mcpToolPrefix, parseMcpList } from "./connector-list.service.js";

const MACHINE_LIST = [
  "Checking MCP server health…",
  "",
  "claude.ai Claude Docs: https://docs.example/mcp - ✔ Connected",
  "plugin:chrome-devtools-mcp:chrome-devtools: npx chrome-devtools-mcp@1.9.0 - ✔ Connected",
  "plugin:claude-mem:mcp-search: node -e const f=require('fs');f.granola=1 - ✔ Connected",
  "plugin:design:notion: https://mcp.notion.example/mcp (HTTP) - ! Needs authentication",
  "plugin:design:asana: https://mcp.asana.example/sse (HTTP) - ✘ Failed to connect - Incompatible auth server",
  "plugin:design:google calendar:  (HTTP) - - Not configured",
  "playwright: npx -y @playwright/mcp@latest - ✔ Connected",
].join("\n");

function withGranola(line: string): string {
  return `${MACHINE_LIST}\n${line}\n`;
}

test("this machine's list plus a connected Granola line parses to connected", () => {
  const check = parseMcpList(
    withGranola(
      "claude.ai Granola: https://mcp.granola.ai/mcp (HTTP) - ✔ Connected",
    ),
    /granola/i,
  );
  assert.deepEqual(check, { state: "connected", server: "claude.ai Granola" });
  assert.equal(mcpToolPrefix(check.server ?? ""), "mcp__claude_ai_Granola");
});

test("the list without Granola is not-found, even when a command mentions granola", () => {
  assert.deepEqual(parseMcpList(MACHINE_LIST, /granola/i), {
    state: "not-found",
  });
});

test("a Needs authentication line is needs-auth and any other state is failed", () => {
  assert.deepEqual(
    parseMcpList(
      withGranola(
        "claude.ai Granola: https://mcp.granola.ai/mcp (HTTP) - ! Needs authentication",
      ),
      /granola/i,
    ),
    { state: "needs-auth", server: "claude.ai Granola" },
  );
  assert.deepEqual(
    parseMcpList(
      withGranola(
        "granola: https://mcp.granola.ai/mcp (HTTP) - ✘ Failed to connect",
      ),
      /granola/i,
    ),
    { state: "failed", server: "granola" },
  );
});

test("granolaToolName replaces every character outside the tool name set", () => {
  assert.equal(
    mcpToolPrefix("my granola.v2 (work)"),
    "mcp__my_granola_v2__work_",
  );
  assert.equal(mcpToolPrefix("granola-x_1"), "mcp__granola-x_1");
});

test("the first Granola line wins when mcp list shows two", () => {
  assert.deepEqual(
    parseMcpList(
      withGranola(
        "granola-old: https://old.example/mcp (HTTP) - ✘ Failed to connect\nclaude.ai Granola: https://mcp.granola.ai/mcp (HTTP) - ✔ Connected",
      ),
      /granola/i,
    ),
    { state: "failed", server: "granola-old" },
  );
});
