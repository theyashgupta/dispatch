import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import ts from "typescript";

const script = join(dirname(fileURLToPath(import.meta.url)), "move-files.mjs");
const dirs = [];

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * Create a git repository with two files that import each other and return its path.
 */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "move-files-test-"));
  dirs.push(dir);
  const files = {
    "package.json": JSON.stringify({ type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        module: "NodeNext",
        moduleResolution: "NodeNext",
        target: "ES2022",
        strict: true,
        noEmit: true,
      },
      include: ["src"],
    }),
    "src/a/x.ts":
      'import { y } from "../b/y.js";\nexport const x = 1;\nexport const readY = () => y;\n',
    "src/b/y.ts":
      'import { x } from "../a/x.js";\nexport const y = 2;\nexport const readX = () => x;\n',
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "."], { cwd: dir });
  return dir;
}

/**
 * Return the type errors of the fixture project.
 */
function diagnostics(dir) {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(dir, "tsconfig.json"),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  const program = ts.createProgram(config.fileNames, config.options);
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

const moves = {
  "src/a/x.ts": "src/one/x.ts",
  "src/b/y.ts": "src/two/deep/y.ts",
};

for (const order of [
  ["src/a/x.ts", "src/b/y.ts"],
  ["src/b/y.ts", "src/a/x.ts"],
]) {
  test(`two files that import each other move to new folders, ${order[0]} first`, () => {
    const dir = fixture();
    execFileSync(
      process.execPath,
      [script, ...order.flatMap((from) => [from, moves[from]])],
      { cwd: dir, stdio: ["ignore", "pipe", "inherit"] },
    );

    assert.match(
      readFileSync(join(dir, "src/one/x.ts"), "utf8"),
      /from "\.\.\/two\/deep\/y\.js"/,
    );
    assert.match(
      readFileSync(join(dir, "src/two/deep/y.ts"), "utf8"),
      /from "\.\.\/\.\.\/one\/x\.js"/,
    );
    assert.deepEqual(diagnostics(dir), []);
  });
}
