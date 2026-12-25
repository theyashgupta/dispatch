import test from "node:test";
import assert from "node:assert/strict";
import type { Config, Session, SessionUsage, UpdateStatus } from "./types.js";
import { restartFeature } from "./server-version.js";

test("a legacy snapshot can omit update metadata", () => {
  const config: Config = { linearApiKey: "" };
  const session: Session = {
    id: "s",
    createdAt: "2026-10-01",
    updatedAt: "2026-10-01",
  };
  const status: UpdateStatus = {
    current: "4.16.0",
    latest: null,
    updateAvailable: false,
    installMode: "local",
  };
  assert.equal(config.updateMode, undefined);
  assert.equal(status.lastAuto, undefined);
  assert.ok(restartFeature(session.launchVersion, session.runtime));
});

test("usage accepts the automatic permission mode", () => {
  const usage: Pick<SessionUsage, "permissionMode"> = {
    permissionMode: "auto",
  };
  assert.equal(usage.permissionMode, "auto");
});
