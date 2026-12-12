import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";
import { writeConnectorClaude } from "../../test-support/stub-claude.js";

const env = isolateEnv();
const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "connector-stub-"));
process.env.CONNECTOR_STUB_DIR = stubDir;
const { mcpToolPrefix, parseMcpList, readMcpList } =
  await import("./connector-list.service.js");
const accounts =
  await import("../../services/orchestration/claude-accounts.js");

after(() => {
  delete process.env.CONNECTOR_STUB_DIR;
  fs.rmSync(stubDir, { recursive: true, force: true });
  env.cleanup();
});

const MACHINE_LIST = [
  "Checking MCP server health…",
  "",
  "claude.ai Claude Docs: https://docs.example/mcp - ✔ Connected",
  "plugin:chrome-devtools-mcp:chrome-devtools: npx chrome-devtools-mcp@1.9.0 - ✔ Connected",
  "plugin:claude-mem:mcp-search: node -e const f=require('fs');f.notion=1 - ✔ Connected",
  "plugin:design:notion: https://mcp.notion.com/mcp (HTTP) - ! Needs authentication",
  "plugin:design:asana: https://mcp.asana.example/sse (HTTP) - ✘ Failed to connect - Incompatible auth server",
  "plugin:design:google calendar:  (HTTP) - - Not configured",
  "playwright: npx -y @playwright/mcp@latest - ✔ Connected",
].join("\n");

const CLAUDE_AI_CONNECTED =
  "claude.ai Notion: https://mcp.notion.com/mcp - ✔ Connected";
const NOTION = /notion/i;

test("C5: parseMcpList keeps the first match", () => {
  assert.deepEqual(
    parseMcpList(`${MACHINE_LIST}\n${CLAUDE_AI_CONNECTED}\n`, NOTION),
    { state: "needs-auth", server: "plugin:design:notion" },
  );
});

test("C6: mcpToolPrefix turns the server name into the tool prefix", () => {
  assert.equal(mcpToolPrefix("claude.ai Notion"), "mcp__claude_ai_Notion");
});

test("C7: readMcpList returns the fixture text and logs one list read and no model call", async () => {
  const fake = writeConnectorClaude(env.binDir);
  fs.writeFileSync(
    path.join(stubDir, "mcp-list.txt"),
    `${MACHINE_LIST}\n${CLAUDE_AI_CONNECTED}\n`,
  );
  const text = await readMcpList(fake);
  assert.equal(text, `${MACHINE_LIST}\n${CLAUDE_AI_CONNECTED}\n`);
  const calls = fs.readFileSync(path.join(stubDir, "calls.log"), "utf8");
  assert.equal(calls, "mcp list\n");
});

async function useManagedDefault(id: string): Promise<string> {
  const dir = accounts.accountDir(id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  await accounts.adoptManagedDefault({
    id,
    email: "managed@example.com",
    orgId: "org-x",
    orgName: "Org X",
    subscriptionType: "pro",
    createdAt: "2026-09-02T00:00:00.000Z",
    lastLoginAt: "2026-09-02T00:00:00.000Z",
  });
  return dir;
}

test("C8: readMcpList runs on the home login without a managed default and on the managed dir with one", async () => {
  const fake = writeConnectorClaude(env.binDir);
  const log = path.join(stubDir, "config-dir.log");
  fs.rmSync(log, { force: true });
  await readMcpList(fake);
  const dir = await useManagedDefault("44444444-4444-4444-8444-444444444444");
  try {
    await readMcpList(fake);
  } finally {
    await accounts.removeAccount("44444444-4444-4444-8444-444444444444");
  }
  assert.equal(
    fs.readFileSync(log, "utf8"),
    `${process.env.CLAUDE_CONFIG_DIR ?? ""}\n${dir}\n`,
  );
});
