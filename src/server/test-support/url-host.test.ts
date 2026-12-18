import assert from "node:assert/strict";
import test from "node:test";
import { urlHost } from "./url-host.js";

test("reads the host from each fetch input type", () => {
  const url = "https://api.github.com/repos/example";
  for (const input of [url, new URL(url), new Request(url)]) {
    assert.equal(urlHost(input), "api.github.com");
  }
});

test("distinguishes lookalike hosts and ignores credentials, paths and queries", () => {
  assert.equal(
    urlHost("https://registry.npmjs.org.example.com/latest"),
    "registry.npmjs.org.example.com",
  );
  assert.equal(
    urlHost(
      "https://api.github.com@example.com:8080/github?next=registry.npmjs.org",
    ),
    "example.com:8080",
  );
});
