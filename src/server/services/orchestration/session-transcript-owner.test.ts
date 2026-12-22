import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { setTranscriptOwner, ownedTranscriptPage } =
  await import("./session-transcript.js");

after(() => env.cleanup());

const FIXTURE = new URL(
  "../../test-support/fixtures/transcripts/full-session.jsonl",
  import.meta.url,
);
const root = path.join(env.root, "review", "claude-config");
const outside = path.join(env.root, "elsewhere");
fs.mkdirSync(path.join(root, "projects"), { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.copyFileSync(FIXTURE, path.join(outside, "secret.jsonl"));

const files = new Map<string, string>();
setTranscriptOwner("review", (key) => {
  const file = files.get(key);
  return file === undefined
    ? undefined
    : {
        provider: "claude",
        live: true,
        locate: () =>
          Promise.resolve({ path: file, sessionId: key, cwd: "/w", root }),
      };
});

void test("a key whose prefix is no registered owner, or an object method name, finds no transcript", async () => {
  for (const key of [
    "constructor:x",
    "toString:x",
    "__proto__:x",
    "hasOwnProperty:x",
    "unknown:x",
  ]) {
    const page = await ownedTranscriptPage(key, { limit: 50 });
    assert.equal(page.found, false, key);
  }
});

void test("a rooted owner reads a transcript file under its root", async () => {
  const dir = path.join(root, "projects", "-w");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "inside.jsonl");
  fs.copyFileSync(FIXTURE, file);
  files.set("review:inside", file);
  const page = await ownedTranscriptPage("review:inside", { limit: 50 });
  assert.equal(page.found, true);
  assert.ok(page.events.length > 0);
});

void test("a planted folder link out of the root is refused", async () => {
  fs.symlinkSync(outside, path.join(root, "projects", "-linked"));
  files.set(
    "review:dir-link",
    path.join(root, "projects", "-linked", "secret.jsonl"),
  );
  await assert.rejects(ownedTranscriptPage("review:dir-link", { limit: 50 }), {
    name: "ConflictError",
  });
});

void test("a planted file link out of the root is refused", async () => {
  const dir = path.join(root, "projects", "-file");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "link.jsonl");
  fs.symlinkSync(path.join(outside, "secret.jsonl"), file);
  files.set("review:file-link", file);
  await assert.rejects(ownedTranscriptPage("review:file-link", { limit: 50 }), {
    name: "ConflictError",
  });
});

void test("an unknown review key has no transcript", async () => {
  const page = await ownedTranscriptPage("review:gone", { limit: 50 });
  assert.equal(page.found, false);
});
