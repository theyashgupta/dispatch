import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import test from "node:test";
import { isLocalRequest } from "../shared/http/index.js";
import { DISPATCH_INSTANCE_ID } from "../store/data-dir.js";
import { spawnTunnel, sweepStrayTunnels } from "./cloudflared.js";

const suffix = "dispatch.invalid";
const flag = "--http-host-header";

void test("the tunnel rewrites Host to this instance's remote sentinel", () => {
  const stop = new Error("spawn intercepted");
  let args: readonly string[] = [];
  assert.throws(() => {
    void spawnTunnel(4700, (argv) => {
      args = argv;
      throw stop;
    });
  }, stop);
  assert.ok(args.includes(flag));
  const host = args[args.indexOf(flag) + 1];
  assert.match(host, /^[a-f0-9]{12}\.dispatch\.invalid$/);
  assert.equal(host, `${DISPATCH_INSTANCE_ID}.${suffix}`);
  assert.equal(isLocalRequest({ headers: { host } } as IncomingMessage), false);
});

const first = "111111111111";
const second = "222222222222";
const snapshot = [
  `10000001 /bin/cloudflared tunnel ${flag} ${first}.${suffix} --no-autoupdate`,
  `10000002 cloudflared tunnel ${flag} ${second}.${suffix}`,
  `10000003 cloudflared tunnel ${flag} ${suffix}`,
  `10000004 cloudflared tunnel --url ${first}.${suffix}`,
  `10000005 cloudflared tunnel ${flag} ${first}.${suffix}.extra`,
  `10000006 node cloudflared tunnel ${flag} ${suffix}`,
  `10000007 cloudflared tunnel ${flag} other.${suffix}`,
].join("\n");

for (const scope of ["all", "own", "none"] as const) {
  void test(`concurrent boots clear only eligible crashed tunnels in ${scope}`, async (t) => {
    t.mock.method(console, "warn", () => {});
    const prior = process.env.DISPATCH_TEST_SWEEP;
    process.env.DISPATCH_TEST_SWEEP = scope;
    t.after(() => {
      if (prior === undefined) delete process.env.DISPATCH_TEST_SWEEP;
      else process.env.DISPATCH_TEST_SWEEP = prior;
    });
    async function boot(id: string, own: number) {
      const stopped: number[] = [];
      let failed = true;
      const tools = {
        id,
        read: () =>
          failed ? Promise.reject(new Error("ps")) : Promise.resolve(snapshot),
        stop: (pid: number) => stopped.push(pid),
      };
      assert.equal(await sweepStrayTunnels(tools), 0);
      assert.deepEqual(stopped, []);
      failed = false;
      const expected = scope === "none" ? [] : [own];
      if (scope === "all") expected.push(10000003);
      assert.equal(await sweepStrayTunnels(tools), expected.length);
      assert.deepEqual(stopped, expected);
    }
    await Promise.all([boot(first, 10000001), boot(second, 10000002)]);
  });

  void test(`each boot reports foreign tunnel pids together in ${scope}`, async (t) => {
    const prior = process.env.DISPATCH_TEST_SWEEP;
    process.env.DISPATCH_TEST_SWEEP = scope;
    t.after(() => {
      if (prior === undefined) delete process.env.DISPATCH_TEST_SWEEP;
      else process.env.DISPATCH_TEST_SWEEP = prior;
    });
    const warnings: string[] = [];
    t.mock.method(console, "warn", (message: unknown) => {
      if (typeof message === "string" && message.startsWith("[cloudflared]"))
        warnings.push(message);
    });
    let reads = 0;
    let rows = snapshot.replace(second, first);
    const tools = {
      id: first,
      read: () => {
        reads++;
        return Promise.resolve(rows);
      },
      stop: () => {},
    };
    await sweepStrayTunnels(tools);
    assert.deepEqual(warnings, []);
    rows =
      snapshot + `\n10000008 cloudflared tunnel ${flag} ${second}.${suffix}`;
    for (let boot = 1; boot <= 2; boot++) {
      await sweepStrayTunnels(tools);
      assert.equal(warnings.length, scope === "none" ? 0 : boot);
      if (scope === "none") continue;
      const message = warnings[boot - 1];
      assert.match(message, /2 .*10000002, 10000008/);
      assert.match(message, /crash/);
      assert.match(message, /public URL/);
      assert.match(message, /stop/i);
    }
    assert.equal(reads, scope === "none" ? 0 : 3);
  });
}
