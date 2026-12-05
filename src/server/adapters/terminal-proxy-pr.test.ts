import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, test } from "node:test";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
fs.writeFileSync(
  path.join(env.binDir, "ttyd"),
  '#!/bin/sh\necho "Listening on port: $TTYD_STUB_PORT" >&2\nexec sleep 30\n',
  { mode: 0o755 },
);
const { ensureTtyd, killTtyd } = await import("./ttyd.js");
const { resolveLiveTtydPort } = await import("./terminal-proxy.js");

const upstream = http.createServer((_req, res) => res.end());
await new Promise<void>((resolve) =>
  upstream.listen(0, "127.0.0.1", () => resolve()),
);
const port = (upstream.address() as { port: number }).port;
const name = "dsp-pr-api-12";
after(() => {
  killTtyd(name);
  upstream.close();
  env.cleanup();
});

test("a pull request review id resolves to the ttyd Dispatch spawned for that tmux name", async () => {
  assert.equal(resolveLiveTtydPort(name), null);
  process.env.TTYD_STUB_PORT = String(port);
  await ensureTtyd(name, name);
  assert.equal(resolveLiveTtydPort(name), port);
});

test("an id outside the review pattern never resolves through the review path", () => {
  for (const id of ["dsp-pr-API-12", "dsp-pr-", "dsp-pr-a/b", "x-dsp-pr-a"]) {
    assert.equal(resolveLiveTtydPort(id), null, id);
  }
});
