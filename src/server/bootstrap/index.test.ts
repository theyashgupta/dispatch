import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { mountApi } = await import("./index.js");
const { serverVersionHeader } = await import("../modules/updates/index.js");
const { remoteAuthRouter } = await import("../routes/remote-auth-gate.js");
const express = (await import("express")).default;

test("version middleware runs before parsers can reject API requests", (t) => {
  const app = express();
  const use = t.mock.method(app, "use");
  mountApi(app, express.Router());
  assert.equal(use.mock.calls[0]?.arguments[0], serverVersionHeader);
  assert.equal(use.mock.calls[1]?.arguments[0], remoteAuthRouter);
});
