import test from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_MARKER_PREFIX } from "../../../shared/marker-key.js";
import { markerKey, parseLastMarker } from "./parse.js";

void test("no printed status line gives the key of a permission dialog", () => {
  for (const printed of [
    "DISPATCH_STATUS: NEEDS_INPUT - permission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT -\npermission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT - \n  permission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT - \\npermission dialog 1",
    "DISPATCH_STATUS: NEEDS_INPUT - \r\npermission dialog 1",
  ]) {
    const marker = parseLastMarker(printed);
    assert.ok(marker, printed);
    const key = markerKey(marker);
    assert.match(key, /permission dialog 1$/);
    assert.equal(key.startsWith(PERMISSION_MARKER_PREFIX), false, printed);
  }
});
