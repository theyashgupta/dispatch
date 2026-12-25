import test from "node:test";
import assert from "node:assert/strict";
import { fileSearchHandlers } from "./file-search.controller.js";

test("refuses a request without same-origin fetch before resolving the owner", (t) => {
  t.mock.method(console, "warn", () => undefined);
  const [guard] = fileSearchHandlers(() => assert.fail());
  assert.throws(
    () => guard({ headers: {} } as never, {} as never, () => assert.fail()),
    { status: 403 },
  );
});
test("resolves only the owner params and returns records", async () => {
  const [, handler] = fileSearchHandlers((params) => {
    assert.deepEqual(params, { id: "one" });
    return "";
  });
  let body: unknown;
  await handler(
    { params: { id: "one" }, query: { q: "" } } as never,
    {
      json: (data: unknown) => {
        body = data;
      },
    } as never,
    () => assert.fail(),
  );
  assert.deepEqual(body, []);
});
