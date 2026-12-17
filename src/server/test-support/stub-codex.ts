import fs from "node:fs";
import path from "node:path";

const STUB_CODEX = `
const fs = require("node:fs");
const mode = process.env.CODEX_STUB_MODE || "ready";
const log = process.env.CODEX_STUB_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ argv: process.argv.slice(2) }) + "\\n");
if (mode === "crash") process.exit(3);
if (process.env.CODEX_STUB_PID) fs.writeFileSync(process.env.CODEX_STUB_PID, String(process.pid));
if (mode === "noisy") fs.writeSync(2, "x".repeat(256 * 1024));
const effort = (e) => ({ reasoningEffort: e, description: e });
const model = (id, extra) => ({
  id, model: id, displayName: id.toUpperCase(), description: "", hidden: false, isDefault: false,
  defaultReasoningEffort: "medium", supportedReasoningEfforts: ["low", "medium", "high"].map(effort), ...extra,
});
const pages = {
  first: { data: [model("gpt-stub-a", { isDefault: true }), model("gpt-stub-hidden", { hidden: true })], nextCursor: "p2" },
  p2: { data: [model("gpt-stub-b", { defaultReasoningEffort: "low" })], nextCursor: null },
};
const account = {
  ready: { account: { type: "chatgpt", email: "stubuser@example.com", planType: "prolite", workspaceName: null },
    userId: "user-stub-id", requiresOpenaiAuth: true, workspaceRouting: { chatgptAccountId: "acct-stub-id" } },
  "logged-out": { account: null, requiresOpenaiAuth: true },
};
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    const m = JSON.parse(line);
    if (log) fs.appendFileSync(log, JSON.stringify({ method: m.method, params: m.params }) + "\\n");
    if (mode === "hang") continue;
    if (m.method === "initialize") {
      process.stdout.write("null\\n");
      send({ method: "skills/changed", params: {} });
      send({ id: 2, method: "item/tool/requestUserInput", params: {} });
      send({ id: m.id, result: { userAgent: m.params.clientInfo.name + "/9.9.9 (Stub OS)", codexHome: "/stub", platformFamily: "unix", platformOs: "macos" } });
    } else if (m.method === "account/read") {
      if (mode === "rpc-error") send({ id: m.id, error: { code: -32603, message: "stub failure" } });
      else send({ id: m.id, result: account[mode] || account.ready });
    } else if (m.method === "model/list") {
      send({ id: m.id, result: pages[m.params.cursor || "first"] });
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`;

/**
 * Write a stub `codex` into a bin dir that answers the app-server JSON lines protocol.
 *
 * @remarks `CODEX_STUB_MODE` picks ready, logged-out, rpc-error, noisy (256 KB of stderr), hang or crash.
 * `CODEX_STUB_PID` names a file that gets the stub pid. Each initialize answer comes after a `null`
 * line and a server request that reuses id 2, so Dispatch must skip both. `CODEX_STUB_LOG`
 * names a file that gets the argv and each received method with its params, so a test can prove
 * which calls Dispatch made. The shebang names the running node by its absolute path, so a test PATH
 * of only the bin dir and the system dirs can never reach a real `codex`.
 */
export function writeStubCodex(binDir: string): string {
  const file = path.join(binDir, "codex");
  fs.writeFileSync(file, `#!${process.execPath}${STUB_CODEX}`, {
    mode: 0o755,
  });
  return file;
}
