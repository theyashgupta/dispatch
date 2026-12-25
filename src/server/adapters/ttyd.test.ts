import assert from "node:assert/strict";
import test from "node:test";
import { TTYD_RUNTIME_REVISION_RETAINED_KEY } from "./ttyd-fingerprint.js";
import { adoptAndSweep, findDspTtydOrphans, getLiveTtydPort } from "./ttyd.js";

const first = "111111111111";
const second = "222222222222";
const revision = TTYD_RUNTIME_REVISION_RETAINED_KEY;
const snapshot = [
  `10000001 ttyd -t DISPATCH_TTYD_INSTANCE_${first}=1 tmux attach`,
  `10000002 ttyd -t DISPATCH_TTYD_INSTANCE_${second}=1 tmux attach`,
  "10000003 ttyd -b /sessions/old/terminal",
  `10000004 ttyd -t ${revision} 1 -t DISPATCH_TTYD_INSTANCE_${first} 1`,
  `10000005 ttyd -t ${revision} 1 -t DISPATCH_TTYD_INSTANCE_${second} 1`,
  "10000006 ttyd bash",
].join("\n");

for (const scope of ["all", "own", "none"] as const) {
  void test(`concurrent boots adopt live terminals and scope orphan and purge lists in ${scope}`, async (t) => {
    const prior = process.env.DISPATCH_TEST_SWEEP;
    process.env.DISPATCH_TEST_SWEEP = scope;
    t.after(() => {
      if (prior === undefined) delete process.env.DISPATCH_TEST_SWEEP;
      else process.env.DISPATCH_TEST_SWEEP = prior;
    });
    async function boot(id: string, own: number) {
      const session = `${scope}-${id}`;
      const stopped: number[] = [];
      let failed = true;
      const tools = {
        id,
        read: () =>
          failed ? Promise.reject(new Error("ps")) : Promise.resolve(snapshot),
        views: () => Promise.resolve(),
        probe: () => Promise.resolve(true),
        owners: () => Promise.resolve(new Map([[8000, own + 3]])),
        stop: (pids: number[]) => stopped.push(...pids),
      };
      const live = [{ session, port: 8000 }];
      assert.equal((await adoptAndSweep(live, tools)).size, 0);
      assert.deepEqual(await findDspTtydOrphans(tools), []);
      assert.deepEqual(stopped, []);
      failed = false;
      assert.deepEqual(await adoptAndSweep(live, tools), new Set([session]));
      assert.equal(getLiveTtydPort(session), 8000);
      const expected = scope === "none" ? [] : [own];
      if (scope === "all") expected.push(10000003);
      assert.deepEqual(stopped, expected);
      if (scope !== "none") expected.push(own + 3);
      assert.deepEqual(await findDspTtydOrphans(tools), expected);
    }
    await Promise.all([boot(first, 10000001), boot(second, 10000002)]);
  });
}
