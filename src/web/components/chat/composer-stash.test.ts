import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  stashSnippet,
  stashEntry,
  readStash,
  updateStash,
  appendPrompt,
} from "./composer-stash.js";
test("the cumulative limit skips only files that do not fit", () => {
  const files = [
    { name: "big", data: "A".repeat(2699996) },
    { name: "extra", data: "YmFyYmFy" },
    { name: "small", data: "Zm9v" },
  ];
  const entry = stashEntry("draft  ", files);
  assert.deepEqual(entry.attachments, [files[0], files[2]]);
  assert.deepEqual(entry.droppedNames, ["extra"]);
  assert.equal(entry.text, "draft");
});
test("bad data is empty and the hundredth draft is never evicted", () => {
  for (const raw of [null, "{", '{"version":1,"entries":[null]}'])
    assert.deepEqual(readStash(raw), []);
  let raw: string | null = null;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, v: string) => {
      raw = v;
    },
  };
  for (let i = 0; i < 100; i++)
    assert.equal(updateStash(storage, stashEntry(String(i), [])), null);
  assert.match(updateStash(storage, stashEntry("overflow", [])) ?? "", /100/);
  assert.equal(readStash(raw)[0].text, "99");
  assert.equal(readStash(raw)[99].text, "0");
});
test("two writers take the latest list for every stash and delete", () => {
  let raw: string | null = null;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, v: string) => {
      raw = v;
    },
  };
  const first = stashEntry("A", []);
  const second = stashEntry("B", []);
  updateStash(storage, first);
  updateStash(storage, second);
  updateStash(storage, first.id);
  assert.deepEqual(readStash(raw), [second]);
  assert.ok(updateStash(storage, first.id));
});
test("restore appends after a blank line and preserves attachment-only drafts", () => {
  assert.equal(appendPrompt("here  ", "there"), "here\n\nthere");
  assert.equal(appendPrompt("  ", "there"), "there");
  assert.equal(appendPrompt("here  ", ""), "here  ");
});

test("a stash snippet uses filenames for attachment-only drafts and limits long labels", () => {
  assert.equal(
    stashSnippet(stashEntry("", [{ name: "note", data: "YWJj" }])),
    "note",
  );
  assert.equal(
    stashSnippet(stashEntry("open\n the file", [])),
    "open the file",
  );
  assert.ok(stashSnippet(stashEntry("a".repeat(1000), [])).length <= 91);
});

test("third party notices credit each adapted chat tool", () => {
  const notices = readFileSync(
    new URL("../../../../THIRD_PARTY_NOTICES.md", import.meta.url),
    "utf8",
  );
  for (const file of [
    "composer-keys.ts",
    "composer-stash.ts",
    "thread-find.ts",
    "StashMenu.tsx",
    "ThreadFindBar.tsx",
  ]) {
    assert.ok(notices.includes("src/web/components/chat/" + file), file);
  }
});
