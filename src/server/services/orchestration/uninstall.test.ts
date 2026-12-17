import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
installFakeTmux(env);
const { scanFootprint } = await import("./uninstall.js");
after(() => env.cleanup());

void test("uninstall removes both hook scripts", async () => {
  for (const name of ["hook.sh", "question-hook.sh"]) {
    const file = path.join(env.dispatchDir, name);
    fs.writeFileSync(file, "");
    assert.ok((await scanFootprint({ purge: false })).remove.includes(file));
  }
});
