import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";

const env = isolateEnv();
installFakeTmux(env);
after(() => env.cleanup());
const { orphanedSessions, setViewSweep, startMarkerWatcher } =
  await import("./watcher.js");

void test("a review session ttyd is never reaped, a card session without a live pane is", () => {
  const live = new Set(["dsp-LOCAL-1"]);
  assert.deepEqual(
    orphanedSessions(
      ["dsp-LOCAL-1", "dsp-LOCAL-2", "dsp-pr-acme-api-13"],
      live,
    ),
    ["dsp-LOCAL-2"],
  );
});

void test("the stream owns the Codex ttyd even though it is absent from the watched panes", () => {
  assert.deepEqual(orphanedSessions(["dsp-codex-view-one"], new Set()), []);
});

void test("the marker tick checks stream views even with no ordinary panes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let sweeps = 0;
  setViewSweep(() => {
    sweeps++;
    return Promise.resolve();
  });
  t.after(() => setViewSweep(null));
  startMarkerWatcher("hooks");
  await Promise.resolve();
  assert.equal(sweeps, 1);
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.equal(sweeps, 2);
});
