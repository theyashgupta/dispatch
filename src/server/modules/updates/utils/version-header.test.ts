import test from "node:test";
import assert from "node:assert/strict";
import { readCurrentVersion } from "../../../services/orchestration/update.js";
import { serverVersionHeader } from "./version-header.js";

test("only API responses carry the running version", () => {
  for (const path of ["/api", "/api/update", "/apiary", "/"]) {
    const headers = new Map<string, string>();
    let next = false;
    serverVersionHeader({ path }, headers, () => {
      next = true;
    });
    assert.ok(next);
    assert.equal(
      headers.get("x-dispatch-version"),
      /^\/api(\/|$)/.test(path) ? readCurrentVersion() : undefined,
    );
  }
});
