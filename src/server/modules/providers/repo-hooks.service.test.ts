import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
  const mark = path.join(dest, ".dispatch-owned");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(
    path.join(src, "settings.json"),
    '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"true"}]}]}}',
  );
  const sync = (enabled = true, review = false) =>
    syncRepoHooks(ws, [repo], enabled, review);
  return { root, src, dest, mark, settings, sync };
}

test("Dispatch replaces settings before the mark and hashes the exact bytes", async (t) => {
  const { settings, mark, sync, src } = fixture(t);
  const rename = t.mock.method(fs, "rename");
  for (const command of ["true", "false"]) {
    const source = path.join(src, "settings.json");
    fs.writeFileSync(
      source,
      fs.readFileSync(source, "utf8").replace("true", command),
    );
    await sync();
    const bytes = fs.readFileSync(settings);
    assert.deepEqual(Object.keys(JSON.parse(bytes.toString()) as object), [
      "hooks",
    ]);
    assert.ok(bytes.includes(command));
    assert.deepEqual(JSON.parse(fs.readFileSync(mark, "utf8")), {
      file: "settings.json",
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    assert.deepEqual(
      rename.mock.calls.map((call) => path.basename(String(call.arguments[1]))),
      ["settings.json", ".dispatch-owned"],
    );
    rename.mock.resetCalls();
  }
});

test("The policy leaves a new workspace alone when it is off", async (t) => {
  const { dest, sync } = fixture(t);
  await sync(false);
  assert.equal(fs.existsSync(dest), false);
});

for (const reason of ["policy off", "review", "no hooks"]) {
  test(`Dispatch removes both owned files for ${reason}`, async (t) => {
    const { src, settings, mark, sync } = fixture(t);
    await sync();
    assert.ok(fs.existsSync(settings) && fs.existsSync(mark));
    if (reason === "no hooks") fs.rmSync(src, { recursive: true });
    await sync(reason !== "policy off", reason === "review");
    assert.equal(fs.existsSync(settings) || fs.existsSync(mark), false);
  });
}

for (const reason of [
  "missing mark",
  "invalid JSON",
  "wrong file",
  "changed settings",
  "unreadable mark",
  "settings link",
  "mark link",
]) {
  test(`Dispatch keeps both paths and warns for ${reason}`, async (t) => {
    const { root, settings, mark, sync } = fixture(t);
    await sync();
    if (reason === "missing mark") fs.rmSync(mark);
    if (reason === "invalid JSON") fs.writeFileSync(mark, "{");
    if (reason === "wrong file")
      fs.writeFileSync(
        mark,
        fs.readFileSync(mark, "utf8").replace("settings.json", "other.json"),
      );
    if (reason === "changed settings") fs.appendFileSync(settings, " ");
    if (reason.endsWith("link")) {
      const file = reason === "mark link" ? mark : settings;
      const other = path.join(root, "other");
      fs.renameSync(file, other);
      fs.symlinkSync(other, file);
    }
    if (reason === "unreadable mark") {
      const read = fs.promises.readFile;
      t.mock.method(
        fs.promises,
        "readFile",
        (file: string, encoding?: BufferEncoding) =>
          file === mark
            ? Promise.reject(new Error("Cannot read the mark."))
            : read(file, encoding),
      );
    }
    const snapshot = () =>
      [settings, mark].map((file) =>
        fs.existsSync(file)
          ? [fs.lstatSync(file).ino, fs.readFileSync(file)]
          : null,
      );
    const before = snapshot();
    const warn = t.mock.method(console, "warn", () => {});
    for (const enabled of [true, false]) {
      await sync(enabled);
      assert.equal(warn.mock.callCount(), 1);
      warn.mock.resetCalls();
      assert.deepEqual(snapshot(), before);
    }
  });
}

test("The step ignores local settings and links outside the repository", async (t) => {
  const { root, src, dest, sync } = fixture(t);
  const file = path.join(src, "settings.json");
  fs.renameSync(file, path.join(src, "settings.local.json"));
  fs.copyFileSync(
    path.join(src, "settings.local.json"),
    path.join(root, "outside"),
  );
  fs.symlinkSync(path.join(root, "outside"), file);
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
  const warn = t.mock.method(console, "warn", () => {});
  await sync();
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(fs.readdirSync(root), ["ws"]);
});
