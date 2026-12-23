import { test } from "node:test";
import assert from "node:assert/strict";
import { codexProbe, lookupProvider } from "../providers/index.js";
import { readCodexAccount, listProviders } from "./provider-status.service.js";

test("one failed check leaves other providers visible", async (t) => {
  t.mock.method(lookupProvider("claude"), "detect", () =>
    Promise.reject(new Error("private")),
  );
  t.mock.method(lookupProvider("codex"), "detect", () =>
    Promise.resolve({
      state: "ready",
      version: "0.178.0",
      tested: true,
    }),
  );
  assert.deepEqual(await listProviders(), [
    {
      id: "claude",
      label: "Claude",
      state: "error",
      version: null,
      tested: false,
    },
    {
      id: "codex",
      label: "Codex",
      state: "ready",
      version: "0.178.0",
      tested: true,
    },
  ]);
});

test("a short masked address keeps its original mask", async (t) => {
  t.mock.method(codexProbe, "snapshot", () =>
    Promise.resolve({
      status: { state: "ready", version: "0.178.0" },
      identity: { email: "***@example.org" },
    }),
  );
  assert.deepEqual(await readCodexAccount(false), {
    state: "ready",
    version: "0.178.0",
    failureKind: undefined,
    maskedEmail: "***@example.org",
  });
});
