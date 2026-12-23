import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

test("routes and controllers may import Claude services only through the allowed pairs", async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "account-imports-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const write = (file, content) => {
    const target = path.join(cwd, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  write("tsconfig.json", "{}");
  const accounts = "orchestration/claude-accounts";
  const operations = [
    "orchestration/claude-login",
    "orchestration/claude-usage",
    "orchestration/claude-account-ops",
  ];
  const launch = "domain/claude-launch";
  const services = [accounts, ...operations, launch];
  const fixtures = [
    ["routes/accounts.route.ts", operations],
    ["routes/board-schemas.ts", [launch]],
    ["routes/boards-schemas.ts", [launch]],
    ["routes/other.route.ts", []],
    ["modules/example/example.controller.ts", []],
    ["modules/example/controllers/nested.controller.ts", []],
    ["routes/accounts.route.test.ts", services],
  ];
  for (const name of services)
    write(`src/server/services/${name}.ts`, "export {};");
  for (const [file] of fixtures) {
    const relative = path.posix.relative(path.posix.dirname(file), "services");
    write(
      `src/server/${file}`,
      services.map((name) => `import "${relative}/${name}.js";`).join("\n"),
    );
  }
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
  for (const [file, allowed] of fixtures) {
    await t.test(file, () => {
      const source = `src/server/${file}`;
      const targets = services.map((name) => `src/server/services/${name}.ts`);
      assert.deepEqual(
        modules
          .find((m) => m.source === source)
          .dependencies.map((d) => d.resolved)
          .sort(),
        targets.toSorted(),
        source,
      );
      assert.deepEqual(
        summary.violations
          .filter(
            (v) =>
              v.from === source &&
              v.rule.name.startsWith("routes-no-claude-services"),
          )
          .map((v) => v.to)
          .sort(),
        targets.filter((_, i) => !allowed.includes(services[i])).sort(),
        source,
      );
    });
  }
});
