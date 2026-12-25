import assert from "node:assert/strict";
import test, { after } from "node:test";
import { isolateEnv } from "../test-support/fixtures.js";
import { installFakeTmux } from "../test-support/fake-tmux.js";

const env = isolateEnv();
installFakeTmux(env);
after(() => env.cleanup());
const { resolveLiveTtydPort } = await import("./terminal-proxy.js");

void test("only a Codex session's own view can supply its live ttyd port", () => {
  const session = {
    id: "one",
    provider: "codex",
    viewSession: "dsp-codex-view-one",
    ttydPort: 1234,
    createdAt: "",
    updatedAt: "",
  };
  const resolve = (id: string, record = session, port: number | null = 4567) =>
    resolveLiveTtydPort(
      id,
      () => [{ sessions: [record] }],
      (name) => (name === record.viewSession ? port : null),
    );
  assert.equal(resolve("one"), 4567);
  assert.equal(resolve("one", session, null), null);
  assert.equal(resolve("two"), null);
  assert.equal(resolve("one", { ...session, provider: "claude" }), null);
  assert.equal(
    resolve("one", { ...session, viewSession: "dsp-codex-view-two" }),
    null,
  );
});
