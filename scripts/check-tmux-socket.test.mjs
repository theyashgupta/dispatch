import assert from "node:assert/strict";
import test from "node:test";
import { scanSource } from "./check-tmux-socket.mjs";

const KS = "kill-" + "server";
const KSESS = "kill-" + "session";

const fails = (file, text) => assert.ok(scanSource(file, text).length > 0);
const passes = (file, text) => assert.deepEqual(scanSource(file, text), []);

void test("a bare kill-server argv array fails", () => {
  fails("a.mjs", `run("tmux", ["${KS}"]);`);
});

void test("an argv array with -L passes", () => {
  passes("a.mjs", `run("tmux", ["-L", label, "${KS}"]);`);
});

void test("an argv array with -S passes for kill-session", () => {
  passes("a.ts", `run("tmux", ["-S", sock, "${KSESS}", "-t", name]);`);
});

void test("a TMUX_SERVER_ARGS spread passes in a test file", () => {
  passes("a.test.ts", `run("tmux", [...tmux.TMUX_SERVER_ARGS, "${KS}"]);`);
});

void test("a TMUX_SERVER_ARGS spread fails outside test files", () => {
  fails("scripts/a.ts", `run("tmux", [...TMUX_SERVER_ARGS, "${KS}"]);`);
});

void test("a wrapper call without the socket fails", () => {
  fails("a.ts", `await raw(["${KS}"]);`);
});

void test("a comment never matches", () => {
  passes("a.ts", `/** tmux ${KS} kills the default server */\nconst x = 1;`);
});

void test("a bare shell line fails and reports its line", () => {
  assert.deepEqual(
    scanSource("a.sh", `set -e\ntmux ${KS}\n`).map((v) => v.line),
    [2],
  );
});

void test("a shell line with -S passes", () => {
  passes("a.sh", `tmux -S "$sock" ${KS}\n`);
});

void test("env -u TMUX with -S passes", () => {
  passes("a.sh", `env -u TMUX tmux -S "$sock" ${KS}\n`);
});

void test("a socket path that contains the word tmux passes", () => {
  passes("a.sh", `tmux -S "$dir/tmux.sock" ${KS}\n`);
});

void test("each verb pairs with its own tmux command", () => {
  fails("a.sh", `tmux -L a new-session; tmux ${KS}\n`);
});

void test("a template literal command without the socket fails", () => {
  fails("a.mjs", "execSync(`tmux " + KSESS + " -t ${n}`);");
});

void test("a template literal command with -L passes", () => {
  passes("a.mjs", "execSync(`tmux -L ${l} " + KSESS + " -t ${n}`);");
});

void test("socket args hidden in a shell variable fail", () => {
  fails("a.sh", `tmux "$@" ${KS}\n`);
});

void test("a bare kill in a package.json script fails", () => {
  fails("package.json", `{"scripts": {"x": "tmux ${KS}"}}`);
});

void test("a path-qualified bare tmux fails", () => {
  fails("a.sh", `/opt/homebrew/bin/tmux ${KS}`);
  passes("a.sh", `/opt/homebrew/bin/tmux -S "$sock" ${KS}`);
});

void test("a script that boots a server without isolateTmux fails", () => {
  const boot = `spawn("node", [join(ROOT, "dist", "server", "bootstrap", "index.js")]);`;
  fails("scripts/a.mjs", boot);
  passes("scripts/a.mjs", `const S = isolateTmux();\n${boot}`);
  passes("src/a.ts", boot);
});

void test("a full-path or quoted tmux after another command fails", () => {
  fails("a.sh", `tmux -L a new-session; /usr/bin/tmux ${KS}`);
  fails("a.sh", `tmux -S s ls && /opt/homebrew/bin/tmux ${KSESS} -t x`);
  fails("a.sh", `"/opt/homebrew/bin/tmux" ${KS}`);
  passes("a.sh", `tmux -S /x/tmux ${KS}`);
});

void test("a script that runs the dispatch CLI without isolateTmux fails", () => {
  fails("scripts/a.mjs", `const E = "dist/server/bootstrap/cli.js";`);
});
