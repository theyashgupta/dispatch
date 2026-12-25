import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { HttpError } from "../errors/index.js";
import { assertUserFetch, requireUserFetch } from "./user-fetch.js";

const ROUTE = "/api/sessions/c1/stream/requests/r1";

function request(headers: Record<string, string>): IncomingMessage {
  return { method: "POST", url: ROUTE, headers } as IncomingMessage;
}

const refused = (err: unknown): boolean =>
  err instanceof HttpError &&
  err.status === 403 &&
  err.code === "answer-needs-user";

test("a fetch of the page itself passes", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  assertUserFetch(request({ "sec-fetch-site": "same-origin" }));
  assert.equal(warn.mock.callCount(), 0);
});

test("a call with no sec-fetch-site, or with any other value, is refused with 403", (t) => {
  t.mock.method(console, "warn", () => undefined);
  for (const value of [undefined, "same-site", "cross-site", "none", ""]) {
    const headers: Record<string, string> =
      value === undefined ? {} : { "sec-fetch-site": value };
    assert.throws(() => assertUserFetch(request(headers)), refused, value);
  }
});

test("a refusal writes one log line with the route and the sec-fetch-site value only", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  assert.throws(
    () =>
      assertUserFetch(
        request({
          "sec-fetch-site": "cross-site",
          cookie: "dispatch_session=cookie-secret",
          "x-dispatch-token": "token-secret",
          authorization: "Bearer bearer-secret",
        }),
      ),
    refused,
  );
  assert.equal(warn.mock.callCount(), 1);
  const line = warn.mock.calls[0].arguments.map(String).join(" ");
  assert.match(line, /POST \/api\/sessions\/c1\/stream\/requests\/r1/);
  assert.match(line, /cross-site/);
  assert.doesNotMatch(line, /secret/);
  assert.doesNotMatch(line, /\n/);
});

test("a forged sec-fetch-site value cannot add a second log line", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  assert.throws(
    () =>
      assertUserFetch(
        request({ "sec-fetch-site": "none\n[server] fake line" }),
      ),
    refused,
  );
  const line = warn.mock.calls[0].arguments.map(String).join(" ");
  assert.doesNotMatch(line, /\n/);
});

test("the middleware calls next only for a fetch of the page", (t) => {
  t.mock.method(console, "warn", () => undefined);
  let passed = 0;
  requireUserFetch(
    request({ "sec-fetch-site": "same-origin" }) as never,
    {} as never,
    () => {
      passed += 1;
    },
  );
  assert.equal(passed, 1);
  assert.throws(
    () =>
      requireUserFetch(request({}) as never, {} as never, () => {
        passed += 1;
      }),
    refused,
  );
  assert.equal(passed, 1);
});

test("refusal logs omit the access code query", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const req = request({});
  req.url = ROUTE + "?code=sample";
  assert.throws(() => assertUserFetch(req), refused);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls[0].arguments), /sample/);
});
