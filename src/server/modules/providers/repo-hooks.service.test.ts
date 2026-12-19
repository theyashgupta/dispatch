import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { syncRepoHooks } from "./repo-hooks.service.js";

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repo-hooks-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = path.join(root, "ws");
  const repo = path.join(ws, "app");
  const src = path.join(repo, ".claude");
  const dest = path.join(ws, ".claude");
  const settings = path.join(dest, "settings.json");
  const rule = path.join(dest, "rules", "app__a.md");
  fs.mkdirSync(path.join(src, "rules"), { recursive: true });
  fs.writeFileSync(
    path.join(src, "settings.json"),
    '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"true"}]}]}}',
  );
  fs.writeFileSync(path.join(src, "rules", "a.md"), "Text");
  const sync = (enabled = true, review = false) =>
    syncRepoHooks(ws, [repo], enabled, review);
  return { root, src, dest, rule, settings, sync };
}

test("An atomic update replaces the marked file and keeps other files", async (t) => {
  const { settings, rule, sync, src } = fixture(t);
  await sync();
  const parsed: unknown = JSON.parse(fs.readFileSync(settings, "utf8"));
  assert.ok(
    typeof parsed === "object" && parsed !== null && "_dispatchOwned" in parsed,
  );
  assert.equal(parsed._dispatchOwned, true);
  const old = rule + ".old";
  fs.linkSync(rule, old);
  fs.writeFileSync(path.join(src, "rules", "a.md"), "New");
  await sync();
  assert.match(fs.readFileSync(rule, "utf8"), /New/);
  assert.match(fs.readFileSync(old, "utf8"), /Text/);
  fs.writeFileSync(settings, "{}");
  const warn = t.mock.method(console, "warn", () => {});
  await sync();
  assert.equal(warn.mock.callCount(), 1);
  await sync(false);
  assert.equal(fs.existsSync(rule), false);
  assert.equal(fs.readFileSync(settings, "utf8"), "{}");
});

test("A review or a missing source removes the files", async (t) => {
  const { settings, rule, sync, src } = fixture(t);
  await sync();
  await sync(true, true);
  assert.equal(fs.existsSync(settings) || fs.existsSync(rule), false);
  await sync();
  fs.rmSync(src, { recursive: true });
  await sync();
  assert.equal(fs.existsSync(settings) || fs.existsSync(rule), false);
});

test("The step ignores local settings and links outside the repository", async (t) => {
  const { root, src, dest, sync } = fixture(t);
  const file = path.join(src, "settings.json");
  fs.renameSync(file, path.join(src, "settings.local.json"));
  fs.copyFileSync(
    path.join(src, "settings.local.json"),
    path.join(root, "outside"),
  );
  for (const target of [file, path.join(src, "rules", "a.md")]) {
    fs.rmSync(target, { force: true });
    fs.symlinkSync(path.join(root, "outside"), target);
  }
  await sync();
  assert.equal(fs.existsSync(dest), false);
});

for (const [name, source] of [
  ["invalid JSON", "{"],
  ["an array for hooks", '{"hooks":[]}'],
  ["a hook event without an array", '{"hooks":{"Stop":1}}'],
] as const) {
  test(`Settings with ${name} give one warning and no hooks`, async (t) => {
    const { src, settings, sync } = fixture(t);
    fs.writeFileSync(path.join(src, "settings.json"), source);
    const warn = t.mock.method(console, "warn", () => {});
    await sync();
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(fs.existsSync(settings), false);
  });
}

test("A link cannot direct writes outside the workspace", async (t) => {
  const { root, dest, sync } = fixture(t);
  fs.symlinkSync(root, dest);
  t.mock.method(console, "warn", () => {});
  await sync();
  assert.deepEqual(fs.readdirSync(root), ["ws"]);
});

test("A user rule stays in place when the policy changes", async (t) => {
  const { sync, rule, settings } = fixture(t);
  await sync();
  fs.writeFileSync(rule, "Keep this rule.");
  const warn = t.mock.method(console, "warn", () => {});
  await sync();
  assert.equal(warn.mock.callCount(), 1);
  await sync(false);
  assert.equal(fs.existsSync(settings), false);
  assert.equal(fs.readFileSync(rule, "utf8"), "Keep this rule.");
});

test("Hyphens in repository and rule names keep the two rules separate", async (t) => {
  const { dest } = fixture(t);
  const ws = path.dirname(dest);
  const repos = ["a", "a-b"].map((name) => path.join(ws, name));
  for (const [index, repo] of repos.entries()) {
    const folder = path.join(repo, ".claude", "rules");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, index === 0 ? "b-c.md" : "c.md"),
      path.basename(repo),
    );
  }
  await syncRepoHooks(ws, repos, true, false);
  assert.deepEqual(fs.readdirSync(path.join(dest, "rules")).sort(), [
    "a-b__c.md",
    "a__b-c.md",
  ]);
});
