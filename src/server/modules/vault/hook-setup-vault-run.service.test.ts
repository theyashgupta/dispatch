import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

test("vault-run sources the local values file without a web request", async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "vault-script-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  process.env.DISPATCH_DIR = dir;
  const { VAULT_RUN_PATH, VAULT_VALUES_PATH, VAULT_DIR, VAULT_METADATA_PATH } =
    await import("../../shared/config/index.js");
  assert.equal(path.dirname(VAULT_RUN_PATH), dir);
  await fs.mkdir(VAULT_DIR);
  await fs.writeFile(VAULT_METADATA_PATH, '{"keys":[]}');
  const { installHookArtifacts } = await import("./hook-setup.service.js");
  await installHookArtifacts("accept");
  const script = await fs.readFile(VAULT_RUN_PATH, "utf8");
  assert.ok(script.includes('VALUES="' + VAULT_VALUES_PATH + '"'));
  assert.match(script, /^\. "\$VALUES"$/m);
  assert.doesNotMatch(script, /\/api\/vault/);
});
