import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isolateEnv } from "../../test-support/fixtures.js";

test("runInstall rejects an unsupported executable before looking it up", async (t) => {
  const env = isolateEnv();
  t.after(() => env.cleanup());
  const { runInstall } = await import("./preflight.js");
  const target = "fixture-tool";
  process.env.PATH = env.binDir;
  writeFileSync(join(env.binDir, target), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  writeFileSync(
    join(env.binDir, "which"),
    '#!/bin/sh\n: > "$0.called"\nexec /usr/bin/which "$@"\n',
    { mode: 0o755 },
  );

  const result = runInstall(target, { interactive: false });
  await assert.rejects(result, Error);
  assert.equal(existsSync(join(env.binDir, "which.called")), false);
});
