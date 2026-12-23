import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

test("only the four remaining Claude operations may be imported by routes", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "account-imports-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const write = (file, content) => {
    const target = path.join(cwd, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  write("tsconfig.json", "{}");
  const route = "src/server/routes/accounts.route.ts";
  const blocked = "orchestration/claude-accounts";
  const imports = [
    blocked,
    "orchestration/claude-login",
    "orchestration/claude-usage",
    "orchestration/claude-account-ops",
    "domain/claude-launch",
  ];
  for (const name of imports)
    write(`src/server/services/${name}.ts`, "export {};");
  const source = imports
    .map((name) => `import "../services/${name}.js";`)
    .join("\n");
  write(route, source);
  write("src/server/routes/accounts.route.test.ts", source);
  const root = path.resolve(import.meta.dirname, "..");
  const result = execFileSync(
    path.join(root, "node_modules/.bin/depcruise"),
    [
      "--config",
      path.join(root, ".dependency-cruiser.cjs"),
      "--output-type",
      "json",
      "src",
    ],
    { cwd, encoding: "utf8" },
  );
  const { summary, modules } = JSON.parse(result);
  assert.equal(
    modules.find((m) => m.source === route).dependencies.length,
    imports.length,
  );
  assert.deepEqual(
    summary.violations.map(({ from, to, rule }) => [from, to, rule.name]),
    [[route, `src/server/services/${blocked}.ts`, "routes-no-claude-services"]],
  );
});
