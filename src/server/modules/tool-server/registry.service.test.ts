import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { join, dirname } from "node:path";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(() => env.cleanup());
const { ToolRegistry } = await import("./registry.service.js");

test("only the latest child owns the chat and a late exit cannot remove its file", () => {
  const registry = new ToolRegistry("127.0.0.1:12345");
  const directory = join(env.dispatchDir, "mcp-tools");
  fs.mkdirSync(directory, { recursive: true });
  fs.chmodSync(directory, 0o755);
  const old = registry.issue("a", "claude");
  assert.ok(old.file);
  assert.equal(dirname(old.file), directory);
  assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
  const current = registry.issue("a", "claude");
  assert.ok(current.file);
  old.revoke();
  assert.equal(fs.existsSync(old.file), false);
  assert.equal(fs.statSync(current.file).mode & 0o777, 0o600);
  const config = JSON.parse(fs.readFileSync(current.file, "utf8")) as {
    mcpServers: {
      dispatch: { url: string; headers: { Authorization: string } };
    };
  };
  const header = config.mcpServers.dispatch.headers.Authorization;
  assert.match(header, /^Bearer [\w-]{43}$/);
  assert.equal(registry.resolve("Bearer " + "x".repeat(43)), undefined);
  assert.ok(fs.existsSync(current.file));
  assert.equal(registry.resolve(header), "a");
  assert.equal(fs.existsSync(current.file), false);
  assert.equal(registry.resolve(header), "a");
  assert.equal(config.mcpServers.dispatch.url, "http://127.0.0.1:12345/mcp");
  assert.equal(registry.resolve("Bearer wrong"), undefined);
  const restart = new ToolRegistry("127.0.0.1:12345");
  assert.equal(restart.resolve(header), undefined);
  registry.clear();
  assert.equal(registry.resolve(header), undefined);
  assert.equal(fs.existsSync(current.file), false);
});

test("replacement and close revoke only their own credentials", () => {
  const registry = new ToolRegistry("127.0.0.1:12345");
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

test("compare every candidate using fixed size SHA-256 digests", (t) => {
  const registry = new ToolRegistry("127.0.0.1:12345");
  const { mcp } = registry.issue("a", "codex");
  assert.ok(mcp);
  const compare = t.mock.method(crypto, "timingSafeEqual");
  syncBuiltinESMExports();
  try {
    assert.equal(registry.resolve("Bearer " + "x".repeat(43)), undefined);
    assert.equal(registry.resolve(mcp.http_headers.Authorization), "a");
    assert.equal(compare.mock.calls.length, 2);
    for (const call of compare.mock.calls) {
      for (const arg of call.arguments)
        assert.ok(Buffer.isBuffer(arg) && arg.length === 32);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("a link cannot redirect a configuration write or mode change", () => {
  const registry = new ToolRegistry("127.0.0.1:12345");
  const directory = join(env.dispatchDir, "mcp-tools");
  fs.rmSync(directory, { recursive: true, force: true });
  fs.symlinkSync(env.binDir, directory);
  const before = fs.statSync(env.binDir).mode;
  assert.throws(() => registry.issue("a", "claude"));
  assert.equal(fs.statSync(env.binDir).mode, before);
});

test("each chat gets 120 requests per rolling minute and a fresh budget on replacement", () => {
  let now = 0;
  const registry = new ToolRegistry("127.0.0.1:12345", () => now);
  registry.issue("a", "codex");
  registry.issue("b", "codex");
  assert.ok(registry.allow("a"));
  now = 1;
  for (let i = 1; i < 120; i++) assert.ok(registry.allow("a"));
  now = 59999;
  assert.equal(registry.allow("a"), false);
  assert.ok(registry.allow("b"));
  now = 60000;
  assert.ok(registry.allow("a"));
  assert.equal(registry.allow("a"), false);
  registry.issue("a", "codex");
  assert.ok(registry.allow("a"));
});
