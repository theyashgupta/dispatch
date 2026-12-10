import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SANDBOX_EXEC,
  reviewSandboxProfile,
  sandboxArgv,
  sbplString,
} from "./review-sandbox.js";

const PATHS = {
  home: "/Users/u",
  worktree: "/Users/u/work/pr-12",
  readOnly: ["/Users/u/repo/.git", "/Users/u/.claude/skills"],
  readWrite: [
    "/Users/u/work/pr-12",
    "/Users/u/.dispatch/reviews/a/claude-config",
  ],
  runsDir: "/Users/u/.dispatch/reviews/a/runs",
};

test("sbplString escapes a quote and a backslash and refuses a control byte", () => {
  assert.equal(sbplString('/a"b\\c'), '"/a\\"b\\\\c"');
  assert.throws(() => sbplString("/a\nb"), /control character/);
  assert.throws(() => sbplString("/a\x7fb"), /control character/);
});

test("the profile hides HOME, then allows the named paths, then denies the secrets last", () => {
  const lines = reviewSandboxProfile(PATHS).split("\n");
  const at = (needle: string) => {
    const i = lines.findIndex((l) => l.includes(needle));
    assert.ok(i >= 0, needle);
    return i;
  };
  const writeDeny = at("(deny file-write*)");
  const homeDeny = at(
    '(deny file-read* (subpath "/Users/u") (subpath "/private/tmp") (subpath "/private/var/folders"))',
  );
  assert.ok(writeDeny < homeDeny);
  const readOnly = at('(allow file-read* (subpath "/Users/u/repo/.git")');
  const readWrite = at(
    '(allow file-read* file-write* (subpath "/Users/u/work/pr-12")',
  );
  const secrets = at('(subpath "/Users/u/.config/gh")');
  assert.ok(homeDeny < readOnly && readOnly < readWrite && readWrite < secrets);
  assert.ok(lines[secrets].startsWith("(deny file-read* file-write*"));
  for (const dir of [".ssh", "Library/Keychains", ".dispatch/vault"]) {
    assert.ok(lines[secrets].includes(`"/Users/u/${dir}"`), dir);
  }
  const roots = at(
    '(deny file-write* (literal "/Users/u/work/pr-12") (literal "/Users/u/.dispatch/reviews/a/claude-config") (require-all (subpath "/Users/u/work/pr-12") (regex #"/\\.git(/|$)")))',
  );
  assert.ok(roots > readWrite);
});

test("the profile lets the session write only findings files in the runs folder", () => {
  const profile = reviewSandboxProfile(PATHS);
  assert.ok(
    profile.includes(
      '(allow file-write* (require-all (subpath "/Users/u/.dispatch/reviews/a/runs") (regex #"/runs/[^/]+/findings\\.json[^/]*$")))',
    ),
  );
  assert.ok(
    !profile.includes('file-write* (subpath "/Users/u/.dispatch/reviews/a")'),
  );
});

test("the profile denies every mach lookup, Apple Events, loopback and unix sockets but DNS", () => {
  const lines = reviewSandboxProfile(PATHS).split("\n");
  assert.ok(lines.includes("(deny mach-lookup)"));
  assert.ok(lines.includes("(deny mach-priv-task-port)"));
  assert.ok(!lines.some((l) => l.startsWith("(allow mach-lookup")));
  assert.ok(lines.includes("(deny appleevent-send)"));
  const sockets = lines.indexOf(
    '(deny network-outbound (remote ip "localhost:*") (remote unix-socket))',
  );
  assert.ok(sockets >= 0);
  assert.ok(lines.findIndex((l) => l.includes("mDNSResponder")) > sockets);
});

test("sandboxArgv runs the launch argv under sandbox-exec with the inline profile", () => {
  const argv = sandboxArgv(PATHS, ["env", "-u", "GH_TOKEN", "/bin/claude"]);
  assert.deepEqual(argv.slice(0, 2), [SANDBOX_EXEC, "-p"]);
  assert.equal(argv[2], reviewSandboxProfile(PATHS));
  assert.deepEqual(argv.slice(3), ["env", "-u", "GH_TOKEN", "/bin/claude"]);
});

test("a context worktree in the read only paths is readable and never writable", () => {
  const context = ["/Users/u/work/pr-12-context/web", "/Users/u/code/web/.git"];
  const profile = reviewSandboxProfile({
    ...PATHS,
    readOnly: [...PATHS.readOnly, ...context],
  });
  const lines = profile.split("\n");
  const read = lines.find((l) => l.startsWith("(allow file-read* (subpath"));
  for (const dir of context) {
    assert.ok(read?.includes(`(subpath "${dir}")`), dir);
    assert.deepEqual(
      lines.filter(
        (l) =>
          l.includes("file-write*") &&
          l.includes(dir) &&
          l.startsWith("(allow"),
      ),
      [],
      dir,
    );
  }
});
