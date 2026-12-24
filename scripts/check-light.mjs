import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const STEPS = [
  ["format:check", "npm", ["run", "format:check"]],
  ["lint", "npm", ["run", "lint"]],
  ["web-layout", "node", ["scripts/web-layout.mjs"]],
  ["server-layout", "node", ["--test", "scripts/server-layout.test.mjs"]],
  ["invariants", "npm", ["run", "invariants"]],
  ["depcruise", "npm", ["run", "depcruise"]],
];

export function checkLight(run = spawnSync, log = console.error) {
  for (const [name, command, args] of STEPS) {
    const { status } = run(command, args, { stdio: "inherit" });
    if (status !== 0) {
      log(`check:light failed at the step ${name}.`);
      return 1;
    }
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = checkLight();
}
