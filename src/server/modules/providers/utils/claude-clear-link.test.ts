import test from "node:test";
import assert from "node:assert/strict";
import { clearedFrom } from "./claude-clear-link.js";

const line = (sessions: unknown[]) =>
  JSON.stringify({ type: "derived-from", sessions });

void test("the id of a clear link is returned from a line or a parsed entry", () => {
  const sessions = [{ type: "claude_code_session", id: "old-1", via: "clear" }];
  assert.equal(clearedFrom(line(sessions)), "old-1");
  assert.equal(clearedFrom({ type: "derived-from", sessions }), "old-1");
});

void test("a link that is not a clear, has a bad id, or is not a derived-from entry gives null", () => {
  const link = (id: string, via: string) =>
    line([{ type: "claude_code_session", id, via }]);
  assert.equal(clearedFrom(link("old-1", "fork")), null);
  assert.equal(clearedFrom(link("../x", "clear")), null);
  assert.equal(
    clearedFrom(link("old-1", "clear").replace("derived-from", "user")),
    null,
  );
  assert.equal(clearedFrom("not json"), null);
  assert.equal(clearedFrom("null"), null);
  assert.equal(clearedFrom(line([])), null);
});
