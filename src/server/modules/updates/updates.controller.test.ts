import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Request, Response } from "express";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { updatesRouter } = await import("./index.js");
const { CONFIG_PATH, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "" });

function settings(method: string, updateMode?: string) {
  return new Promise<{ status: number; body: { updateMode: string } }>(
    (resolve, reject) => {
      let status = 200;
      updatesRouter(
        { method, url: "/update/settings", body: { updateMode } } as Request,
        {
          status(n: number) {
            status = n;
            return this;
          },
          json(body: { updateMode: string }) {
            resolve({ status, body });
          },
        } as unknown as Response,
        reject,
      );
    },
  );
}

test("settings validate and persist the selected mode", async () => {
  assert.equal((await settings("PUT", "sometimes")).status, 400);
  assert.equal((await settings("PUT", "idle")).status, 200);
  assert.equal((await settings("GET")).body.updateMode, "idle");
  const saved = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as {
    updateMode?: string;
  };
  assert.equal(saved.updateMode, "idle");
});
