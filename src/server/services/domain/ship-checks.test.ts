import test from "node:test";
import assert from "node:assert/strict";
import { repoOfRemote } from "./ship-checks.js";

void test("repoOfRemote names a github.com repository and gives null for any other host or a local path", () => {
  const table: [string, string | null][] = [
    ["git@github.com:acme/app.git", "acme/app"],
    ["https://github.com/acme/app.git", "acme/app"],
    ["https://github.com/acme/app", "acme/app"],
    ["ssh://git@github.com/acme/app.git", "acme/app"],
    ["https://user@github.com/acme/app.git/", "acme/app"],
    ["git@GitHub.com:acme/app.git", "acme/app"],
    ["ssh://git@ssh.github.com:443/acme/app.git", "acme/app"],
    ["git@github-work:acme/app.git", null],
    ["ssh://git@github-work:443/acme/app.git", null],
    ["git@ghe.example.com:acme/app.git", null],
    ["ssh://git@ghe.example.com:2222/acme/app.git", null],
    ["/tmp/root/origin.git", null],
    ["../origin.git", null],
    ["../x/origin.git", null],
    ["file:///tmp/root/origin.git", null],
    ["https://github.com/acme", null],
    ["https://github.com/acme/app/extra", null],
    ["", null],
    ["git@github.com:acme/api", "acme/api"],
    ["ssh://git@github.com/acme/api", "acme/api"],
    ["https://github.com/the-org/my.repo-x.git", "the-org/my.repo-x"],
    ["https://gitlab.com/acme/api.git", null],
    ["git@gitlab.com:acme/api.git", null],
    ["https://github.com.evil.com/acme/api", null],
    ["https://evil.com/github.com/acme/api", null],
    ["https://github.com/", null],
    ["not a url", null],
    ["https://github.com/acme/a b", null],
    ['https://github.com/acme/"api"', null],
    ["https://github.com/acme/it's", null],
    ["git@github.com:acme/ap:i", null],
  ];
  for (const [url, expected] of table) {
    assert.equal(repoOfRemote(url), expected, url);
  }
});
