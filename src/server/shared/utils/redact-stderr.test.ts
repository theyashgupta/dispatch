import test from "node:test";
import assert from "node:assert/strict";
import { redactStderr } from "./redact-stderr.js";

void test("stderr keeps the reason but hides addresses, credentials and the home folder", () => {
  assert.equal(
    redactStderr(
      "Cannot read /Users/me/config for a+b@example.org or x@y.net\nsk-abc Bearer abc.def 0123456789abcdef01234567 abcdefghi.abcdefghi.abcdefghi",
      "/Users/me",
    ),
    "Cannot read ~/config for <email> or <email>\n<token> <token> <token> <token>",
  );
});

void test("ENOENT keeps the path but hides a 40-character hex token and an email", () => {
  assert.equal(
    redactStderr(
      "ENOENT: open /Users/x/.dispatch/claude-accounts/settings.json for me@example.org token=0123456789abcdef0123456789abcdef01234567",
      "/Users/x",
    ),
    "ENOENT: open ~/.dispatch/claude-accounts/settings.json for <email> token=<token>",
  );
});
