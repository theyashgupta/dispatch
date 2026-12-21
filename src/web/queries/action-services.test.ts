import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardKey } from "../../shared/types.js";
import { actionServices } from "./action-services.js";

test("item actions use the shared clipboard writer", () => {
  const writeClipboard = () => Promise.resolve();
  const services = actionServices({
    writeClipboard,
    board: "TEST" as BoardKey,
    showUndo: () => {},
    notice: () => {},
    openStart: () => {},
    askAbout: () => {},
  });
  assert.equal(services.copyText, writeClipboard);
});
