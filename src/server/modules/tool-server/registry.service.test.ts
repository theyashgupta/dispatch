import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(() => env.cleanup());
const { ToolRegistry } = await import("./registry.service.js");

test("only the latest child owns the chat and a late exit cannot remove its file", () => {
  const registry = new ToolRegistry("/mcp");
  const old = registry.issue("a", "claude");
  assert.ok(old.file);
  const current = registry.issue("a", "claude");
  assert.ok(current.file);
  old.revoke();
  assert.equal(fs.existsSync(old.file), false);
  assert.equal(fs.statSync(current.file).mode & 0o777, 0o600);
  const config = JSON.parse(fs.readFileSync(current.file, "utf8")) as {
    mcpServers: { dispatch: { headers: { Authorization: string } } };
  };
  const header = config.mcpServers.dispatch.headers.Authorization;
  assert.match(header, /^Bearer [\w-]{43}$/);
  assert.equal(registry.resolve(header), "a");
  assert.equal(current.redact(header), "[redacted]");
  assert.equal(registry.resolve("Bearer wrong"), undefined);
  const restart = new ToolRegistry("/mcp");
  assert.equal(restart.resolve(header), undefined);
  registry.clear();
  assert.equal(registry.resolve(header), undefined);
  assert.equal(fs.existsSync(current.file), false);
});

test("replacement and close revoke only their own credentials", () => {
  const registry = new ToolRegistry("/mcp");
  const first = registry.issue("a", "codex");
  const other = registry.issue("b", "codex");
  const next = registry.issue("a", "codex");
  first.revoke();
  assert.ok(next.mcp && first.mcp && other.mcp);
  assert.equal(
    registry.resolve(first.mcp.http_headers.Authorization),
    undefined,
  );
  assert.equal(registry.resolve(next.mcp.http_headers.Authorization), "a");
  next.revoke();
  assert.equal(
    registry.resolve(next.mcp.http_headers.Authorization),
    undefined,
  );
  assert.equal(registry.resolve(other.mcp.http_headers.Authorization), "b");
});
