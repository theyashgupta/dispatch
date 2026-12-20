import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { run } from "../../shared/exec/index.js";
import {
  initMainRepository,
  commitEmpty,
  worktreeAddNewBranch,
} from "../../shared/git/index.js";
import { REPO_HOOK_GIT } from "./utils/index.js";
import { syncRepoHooks } from "./repo-hooks.service.js";

async function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repo-hooks-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = path.join(root, "ws");
  const repo = path.join(ws, "app");
  const src = path.join(repo, ".claude");
  const dest = path.join(ws, ".claude");
  const settings = path.join(dest, "settings.json");
  const mark = path.join(dest, ".dispatch-owned");
  const main = path.join(root, "main");
  fs.mkdirSync(main);
  await initMainRepository(main);
  const git = (...args: string[]) => run("git", args, { cwd: repo });
  await run("git", ["config", "user.name", "Test"], { cwd: main });
  await run("git", ["config", "user.email", "test@example.com"], { cwd: main });
  await run("git", ["config", "core.hooksPath", "/dev/null"], { cwd: main });
  await commitEmpty(main);
  await worktreeAddNewBranch(main, "../ws/app", "ticket", "main");
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "probe.sh"), "true");
  fs.writeFileSync(path.join(src, ".gitignore"), "ignored\n");
  fs.writeFileSync(
    path.join(src, "settings.json"),
    '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"true"}]}]}}',
  );
  async function accept() {
    await git("add", "-f", ".claude");
    await commitEmpty(repo);
    await git("branch", "-f", "base", "HEAD");
  }
  await accept();
  const entry = { path: repo, base: "base" };
  const sync = (enabled = true, review = false, inherited?: string) =>
    syncRepoHooks(ws, [entry], enabled, review, inherited);
  return { root, src, dest, mark, settings, sync, git, entry, accept, repo };
}

const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");

test("Dispatch writes the mark before the settings and then keeps only the new hash", async (t) => {
  const { settings, mark, sync, src, accept } = await fixture(t);
  const rename = t.mock.method(fs, "rename");
  for (const command of ["true", "false"]) {
    if (command === "false") {
      const source = path.join(src, "settings.json");
      fs.writeFileSync(
        source,
        fs.readFileSync(source, "utf8").replace("true", command),
      );
      await accept();
    }
    rename.mock.resetCalls();
    await sync();
    const bytes = fs.readFileSync(settings);
    assert.deepEqual(Object.keys(JSON.parse(bytes.toString()) as object), [
      "hooks",
    ]);
    assert.ok(!bytes.includes("CLAUDE_PROJECT_DIR"));
    assert.ok(bytes.includes(Buffer.from(command).toString("base64url")));
    assert.deepEqual(JSON.parse(fs.readFileSync(mark, "utf8")), {
      file: "settings.json",
      sha256: [digest(bytes)],
    });
    assert.deepEqual(
      rename.mock.calls.map((call) => path.basename(String(call.arguments[1]))),
      [".dispatch-owned", "settings.json", ".dispatch-owned"],
    );
  }
});

for (const outcome of ["replace", "remove", "protect"]) {
  test(`After an interrupted write Dispatch can ${outcome} the settings`, async (t) => {
    const { dest, settings, mark, sync, src, accept } = await fixture(t);
    await sync();
    const old = fs.readFileSync(settings);
    const source = path.join(src, "settings.json");
    fs.writeFileSync(
      source,
      fs.readFileSync(source, "utf8").replace("true", "false"),
    );
    await accept();
    const warn = t.mock.method(console, "warn", () => {});
    const io: { rename: (...args: Parameters<typeof fs.rename>) => void } = fs;
    const rename = t.mock.method(io, "rename");
    let next: Buffer = Buffer.alloc(0);
    rename.mock.mockImplementationOnce((temp) => {
      next = fs.readFileSync(temp);
      throw new Error("Interrupted settings update.");
    }, 1);
    await sync();
    rename.mock.restore();
    assert.equal(warn.mock.callCount(), 1);
    warn.mock.resetCalls();
    assert.ok(next.length > 0);
    assert.deepEqual(fs.readFileSync(settings), old);
    const pending = fs.readFileSync(mark, "utf8");
    assert.deepEqual(JSON.parse(pending), {
      file: "settings.json",
      sha256: [digest(old), digest(next)],
    });
    if (outcome === "protect") fs.writeFileSync(settings, "user");
    await sync(outcome !== "remove");
    assert.equal(warn.mock.callCount(), outcome === "protect" ? 1 : 0);
    if (outcome === "remove") assert.deepEqual(fs.readdirSync(dest), []);
    else if (outcome === "replace") {
      assert.deepEqual(fs.readFileSync(settings), next);
      assert.deepEqual(JSON.parse(fs.readFileSync(mark, "utf8")), {
        file: "settings.json",
        sha256: [digest(next)],
      });
    } else {
      assert.equal(fs.readFileSync(settings, "utf8"), "user");
      assert.equal(fs.readFileSync(mark, "utf8"), pending);
    }
  });
}

test("The policy leaves a new workspace alone when it is off", async (t) => {
  const { dest, sync } = await fixture(t);
  await sync(false);
  assert.equal(fs.existsSync(dest), false);
});

for (const reason of ["policy off", "review", "no hooks"]) {
  test(`Dispatch removes both owned files for ${reason}`, async (t) => {
    const { src, settings, mark, sync } = await fixture(t);
    await sync();
    assert.ok(fs.existsSync(settings) && fs.existsSync(mark));
    if (reason === "no hooks") fs.rmSync(src, { recursive: true });
    await sync(reason !== "policy off", reason === "review");
    assert.equal(fs.existsSync(settings) || fs.existsSync(mark), false);
  });
}

for (const reason of [
  "missing mark",
  "changed settings",
  "unreadable mark",
  "settings link",
  "mark link",
]) {
  test(`Dispatch keeps both paths and warns for ${reason}`, async (t) => {
    const { root, settings, mark, sync } = await fixture(t);
    await sync();
    if (reason === "missing mark") fs.rmSync(mark);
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
  const { root, src, dest, sync, accept } = await fixture(t);
  const file = path.join(src, "settings.json");
  fs.renameSync(file, path.join(src, "settings.local.json"));
  fs.copyFileSync(
    path.join(src, "settings.local.json"),
    path.join(root, "outside"),
  );
  fs.symlinkSync(path.join(root, "outside"), file);
  await accept();
  await sync();
  assert.equal(fs.existsSync(dest), false);
});

for (const [name, source] of [
  ["invalid JSON", "{"],
  ["an array for hooks", '{"hooks":[]}'],
  ["a hook event without an array", '{"hooks":{"Stop":1}}'],
] as const) {
  test(`Settings with ${name} give one warning and no hooks`, async (t) => {
    const { src, settings, sync, accept } = await fixture(t);
    fs.writeFileSync(path.join(src, "settings.json"), source);
    await accept();
    const warn = t.mock.method(console, "warn", () => {});
    await sync();
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(fs.existsSync(settings), false);
  });
}

test("A link cannot direct writes outside the workspace", async (t) => {
  const { root, dest, sync } = await fixture(t);
  fs.symlinkSync(root, dest);
  const warn = t.mock.method(console, "warn", () => {});
  await sync();
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(fs.readdirSync(root).sort(), ["main", "ws"]);
});

for (const change of [
  "script",
  "settings",
  "staged",
  "untracked",
  "ignored",
  "branch",
  "deleted",
  "missing base",
  "option",
  "git failure",
]) {
  test(`Dispatch removes hooks and warns once after a change to the repository. Case ${change}`, async (t) => {
    const { src, repo, sync, settings, mark, git, entry } = await fixture(t);
    await sync();
    assert.ok(fs.existsSync(settings) && fs.existsSync(mark));
    const script = path.join(src, "probe.sh");
    switch (change) {
      case "script":
        fs.appendFileSync(script, " ");
        break;
      case "settings":
        fs.appendFileSync(path.join(src, "settings.json"), " ");
        break;
      case "staged":
        fs.appendFileSync(script, " ");
        await git("add", ".claude");
        break;
      case "untracked":
      case "ignored":
        fs.writeFileSync(path.join(src, change), "extra");
        break;
      case "branch":
        await git("checkout", "-b", "other");
        fs.appendFileSync(script, " ");
        await git("add", ".claude");
        await commitEmpty(repo);
        break;
      case "deleted":
        fs.rmSync(src, { recursive: true });
        break;
      case "missing base":
        entry.base = "gone";
        break;
      case "option":
        entry.base = "-bad";
        break;
      case "git failure":
        fs.writeFileSync(path.join(repo, ".git"), "invalid");
        break;
    }
    const warn = t.mock.method(console, "warn", () => {});
    await sync();
    assert.equal(warn.mock.callCount(), 1);
    const reason =
      change === "git failure"
        ? /git failed/i
        : change === "missing base" || change === "option"
          ? /base missing/i
          : /not equal/i;
    assert.match(warn.mock.calls[0].arguments.join(" "), reason);
    assert.ok(!fs.existsSync(settings) && !fs.existsSync(mark));
  });
}

test("The inherited branch takes precedence over the remote and local base", async (t) => {
  const { git, sync, settings } = await fixture(t);
  await git("checkout", "-b", "parent", "HEAD");
  await git("update-ref", "refs/remotes/origin/base", "main");
  const warn = t.mock.method(console, "warn", () => {});
  await sync();
  assert.equal(fs.existsSync(settings), false);
  assert.equal(warn.mock.callCount(), 1);
  await sync(true, false, "parent");
  assert.equal(fs.existsSync(settings), true);
});

for (const [reason, contents] of [
  ["policy off", "{"],
  ["review", "{"],
  ["new hooks", "{"],
  ["array", "[]"],
  ["missing hashes", '{"file":"settings.json"}'],
  ["wrong file", '{"file":"other.json","sha256":[]}'],
] as const) {
  test(`Dispatch recovers wrapper commands with a corrupt mark for ${reason}`, async (t) => {
    const { sync, settings, mark } = await fixture(t);
    await sync();
    const fresh = fs.readFileSync(settings);
    const stale = fresh
      .toString()
      .replace(
        Buffer.from("true").toString("base64url"),
        Buffer.from("false").toString("base64url"),
      );
    assert.notEqual(stale, fresh.toString());
    fs.writeFileSync(settings, stale);
    fs.writeFileSync(mark, contents);
    const warn = t.mock.method(console, "warn", () => {});
    await sync(reason !== "policy off", reason === "review");
    if (reason === "policy off" || reason === "review") {
      assert.ok(!fs.existsSync(settings) && !fs.existsSync(mark));
    } else {
      assert.deepEqual(fs.readFileSync(settings), fresh);
      assert.deepEqual(JSON.parse(fs.readFileSync(mark, "utf8")), {
        file: "settings.json",
        sha256: [digest(fresh)],
      });
    }
    assert.equal(warn.mock.callCount(), 0);
  });
}

for (const reason of ["plain command", "extra key", "empty hooks"]) {
  test(`Dispatch keeps user settings with a corrupt mark. Case ${reason}`, async (t) => {
    const { settings, mark, sync } = await fixture(t);
    await sync();
    const data = JSON.parse(fs.readFileSync(settings, "utf8")) as {
      hooks: { Stop: { hooks: { type: string; command: string }[] }[] };
    };
    if (reason === "plain command")
      data.hooks.Stop[0].hooks.push({ type: "command", command: "echo user" });
    const user = JSON.stringify(
      reason === "extra key"
        ? { ...data, env: {} }
        : reason === "empty hooks"
          ? { hooks: {} }
          : data,
    );
    fs.writeFileSync(settings, user);
    fs.writeFileSync(mark, "{");
    const warn = t.mock.method(console, "warn", () => {});
    for (const enabled of [true, false]) {
      await sync(enabled);
      assert.equal(warn.mock.callCount(), 1);
      warn.mock.resetCalls();
      assert.equal(fs.readFileSync(settings, "utf8"), user);
      assert.equal(fs.readFileSync(mark, "utf8"), "{");
    }
  });
}

for (const key of ["core.fsmonitor", "core.hooksPath", "diff.external"]) {
  test(`Git ignores the repository program for ${key}`, async (t) => {
    const { repo, git, sync, settings } = await fixture(t);
    const marker = path.join(repo, "called");
    const program = path.join(repo, "post-index-change");
    fs.writeFileSync(program, '#!/bin/sh\ntouch "$(dirname "$0")/called"\n', {
      mode: 0o755,
    });
    await git(
      "config",
      key,
      key === "core.hooksPath" ? "." : "./post-index-change",
    );
    await sync();
    assert.equal(fs.existsSync(marker), false);
    assert.ok(fs.existsSync(settings));
  });
}

/** Record what Git receives without a test seam in the launch path. */
function recordGit(t: TestContext, root: string) {
  const log = path.join(root, "calls");
  const refs = path.join(root, "refs");
  const original = process.env.PATH;
  fs.writeFileSync(
    path.join(root, "git"),
    `#!/bin/sh
dir=$(dirname "$0")
printf '%s\\0' "$(pwd -P)" "$@" >> "$dir/calls"
printf '\\n' >> "$dir/calls"
for arg do
  if [ "$arg" = for-each-ref ] && [ -f "$dir/refs" ]; then
    exec cat "$dir/refs"
  fi
done
PATH=\${PATH#*:}
exec git "$@"
`,
    { mode: 0o755 },
  );
  process.env.PATH = root + path.delimiter + original;
  t.after(() => {
    process.env.PATH = original;
  });
  return {
    refs,
    calls: () =>
      fs
        .readFileSync(log, "utf8")
        .trimEnd()
        .split("\n")
        .map((line) => line.slice(0, -1).split("\0")),
  };
}

test("Git receives only fixed arguments and the verified commit in the worktree", async (t) => {
  const { git, sync, root, repo, entry, settings } = await fixture(t);
  const base = "feature/x;touch-hacked";
  entry.base = base;
  const inherited = "parent-not-present";
  await git("branch", base, "HEAD");
  const { calls } = recordGit(t, root);
  await sync(true, false, inherited);
  assert.ok(fs.existsSync(settings));
  const fixed = new Set<string>([
    ...REPO_HOOK_GIT.args,
    ...REPO_HOOK_GIT.diff,
    "rev-parse",
    "--show-cdup",
    "for-each-ref",
    "--format=%(refname)%09%(objectname)",
    "refs/heads/",
    "refs/remotes/origin/",
    "diff",
    "--quiet",
    "-".repeat(2),
    ".claude",
    "ls-files",
    "--others",
  ]);
  const recorded = calls();
  assert.equal(recorded.length, 4);
  const ids: string[] = [];
  for (const [cwd, ...args] of recorded) {
    assert.equal(cwd, fs.realpathSync(repo));
    for (const arg of args) {
      for (const value of [path.dirname(repo), repo, entry.base, inherited])
        assert.ok(!arg.includes(value), arg);
      if (!fixed.has(arg)) {
        assert.match(arg, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
        ids.push(arg);
      }
    }
  }
  assert.equal(ids.length, 1);
});

for (const name of ["feat/a b", "x;touch hacked"]) {
  test(`Git reference lookup treats ${name} as literal text`, async (t) => {
    const { git, sync, root, repo, entry, settings } = await fixture(t);
    entry.base = name;
    const id = (await git("rev-parse", "HEAD")).stdout.trim();
    await assert.rejects(git("branch", name, "HEAD"));
    const { refs } = recordGit(t, root);
    const warn = t.mock.method(console, "warn", () => {});
    await sync();
    assert.equal(warn.mock.callCount(), 1);
    assert.match(warn.mock.calls[0].arguments.join(" "), /Base missing/);
    assert.equal(fs.existsSync(settings), false);
    fs.writeFileSync(refs, `refs/heads/${name}\t${id}\n`);
    await sync();
    assert.ok(fs.existsSync(settings));
    assert.equal(warn.mock.callCount(), 1);
    assert.ok(!fs.existsSync(path.join(repo, "hacked")));
  });
}

test("An invalid Git object ID stops the check before diff and gives one warning", async (t) => {
  const { sync, root, settings } = await fixture(t);
  const { refs, calls } = recordGit(t, root);
  fs.writeFileSync(refs, "refs/heads/base\tzzzz\n");
  const warn = t.mock.method(console, "warn", () => {});
  await sync();
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments.join(" "), /Git failed/);
  assert.ok(!fs.existsSync(settings));
  assert.ok(!calls().some((args) => args.includes("diff")));
});
