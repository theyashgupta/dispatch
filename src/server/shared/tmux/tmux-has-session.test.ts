import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
process.env.PATH = env.binDir;
const { hasSession } = await import("./tmux.js");
const binary = path.join(env.binDir, "tmux");

function failTmux(stderr: string, code = 1) {
  fs.writeFileSync(
    binary,
    `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(stderr)} >&2\nexit ${code}\n`,
    { mode: 0o755 },
  );
}

for (const message of [
  "can't find session: nope",
  "no server running on /tmp/tmux-501/default",
  "error connecting to /tmp/tmux-501/default (No such file or directory)",
]) {
  test(`both tmux checks report absence for ${message}`, async () => {
    failTmux(message);
    assert.equal(await hasSession("=nope", { strict: true }), false);
    assert.equal(await hasSession("=nope"), false);
  });
}

for (const [message, code] of [
  ["error connecting to /tmp/tmux-501/default (Permission denied)", 1],
  ["can't find session: another", 1],
  ["can't find session: nope", 2],
  ["unexpected error", 1],
  ["", 1],
] as const) {
  test(`only strict tmux checks reject exit ${code} with ${message || "empty stderr"}`, async () => {
    failTmux(message, code);
    await assert.rejects(hasSession("=nope", { strict: true }), {
      code,
      stderr: `${message}\n`,
    });
    assert.equal(await hasSession("=nope"), false);
  });
}

test("hasSession runs tmux without NODE_ENV", async (t) => {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  process.env.NODE_ENV = "production";
  const output = `${binary}.node-env`;
  fs.writeFileSync(
    binary,
    `#!/bin/sh\nprintf '%s' "\${NODE_ENV-unset}" > "$0.node-env"\n`,
    { mode: 0o755 },
  );
  await hasSession("=nope");
  assert.equal(fs.readFileSync(output, "utf8"), "unset");
});

test("only strict checks reject a missing tmux binary", async () => {
  fs.rmSync(binary, { force: true });
  await assert.rejects(hasSession("=nope", { strict: true }), {
    code: "ENOENT",
    stderr: "",
  });
  assert.equal(await hasSession("=nope"), false);
});
