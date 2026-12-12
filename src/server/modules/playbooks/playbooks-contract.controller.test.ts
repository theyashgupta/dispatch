import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const pidFile = path.join(env.root, "stub.pid");
process.env.PLAYBOOK_STUB_PID = pidFile;
fs.writeFileSync(
  path.join(env.binDir, "claude"),
  `#!/bin/sh
echo $$ > "$PLAYBOOK_STUB_PID"
case "$PLAYBOOK_STUB_MODE" in
  answer) echo "Stub draft"; exit 0 ;;
  sleep) exec sleep 30 ;;
  fail) echo "stub failure" >&2; exit 1 ;;
  empty) exit 0 ;;
esac
exit 0
`,
  { mode: 0o755 },
);
const playbooksDir = path.join(env.dispatchDir, "playbooks");

const express = (await import("express")).default;
const { playbooksRouter } = await import("./playbooks.controller.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");

const app = express();
app.use("/api", express.json({ limit: "5mb" }), playbooksRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  if (fs.existsSync(playbooksDir)) fs.chmodSync(playbooksDir, 0o700);
  server.close();
  env.cleanup();
});

beforeEach(() => {
  if (fs.existsSync(playbooksDir)) fs.chmodSync(playbooksDir, 0o700);
  fs.rmSync(playbooksDir, { recursive: true, force: true });
  fs.rmSync(pidFile, { force: true });
  delete process.env.PLAYBOOK_STUB_MODE;
});

const FENCE = "-".repeat(3);
const validBody = "Do the work.\n";
const markerBody = "DISPATCH_STATUS: DONE - x";

/**
 * Send one request to the playbooks router and return the status and the raw body text.
 */
async function call(
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const res = await fetch(base + route, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

/**
 * The exact error response that the router sends for one error code.
 */
function failure(status: number, code: string) {
  return { status, text: JSON.stringify({ error: code }) };
}

/**
 * Write one playbook file into the temporary playbooks folder.
 *
 * @remarks A null front matter writes the body alone, so the file has no fences.
 */
function writePlaybook(
  slug: string,
  frontMatter: string[] | null,
  body: string,
): void {
  fs.mkdirSync(playbooksDir, { recursive: true });
  const text =
    frontMatter === null
      ? body
      : `${FENCE}\n${frontMatter.join("\n")}\n${FENCE}\n${body}`;
  fs.writeFileSync(path.join(playbooksDir, `${slug}.md`), text);
}

/**
 * Write the two valid playbooks that the list and picker tests share.
 */
function writeValidPair(): void {
  writePlaybook(
    "alpha",
    ["name: Alpha", "when: Small fixes.", "tags: Review, fix"],
    validBody,
  );
  writePlaybook("beta", ["name: Beta", "review: own"], "Review it.\n");
}

const alphaRow = {
  name: "Alpha",
  body: validBody,
  when: "Small fixes.",
  tags: ["review", "fix"],
  slug: "alpha",
};
const betaRow = {
  name: "Beta",
  body: "Review it.\n",
  review: "own",
  slug: "beta",
};

test("GET /playbooks answers 200 with an empty list when the folder does not exist", async () => {
  assert.deepEqual(await call("GET", "/playbooks"), {
    status: 200,
    text: '{"playbooks":[]}',
  });
});

test("GET /playbooks answers 200 with the sorted loadable playbooks and skips the bad files", async () => {
  writeValidPair();
  writePlaybook("empty", ["name: Empty"], "");
  writePlaybook("broken", null, "No front matter.\n");
  writePlaybook("marker", ["name: Marker"], markerBody);
  writePlaybook("bad-review", ["name: Bad", "review: nobody"], validBody);
  assert.deepEqual(await call("GET", "/playbooks"), {
    status: 200,
    text: JSON.stringify({
      playbooks: [
        alphaRow,
        betaRow,
        { name: "Empty", body: "", slug: "empty" },
      ],
    }),
  });
});

test("GET /playbooks/picker answers 200 with empty lists and a null lastUsed on a fresh folder", async () => {
  assert.deepEqual(await call("GET", "/playbooks/picker"), {
    status: 200,
    text: '{"valid":[],"invalid":[],"lastUsed":null}',
  });
});

test("GET /playbooks/picker answers 200 with the sorted valid playbooks", async () => {
  writeValidPair();
  assert.deepEqual(await call("GET", "/playbooks/picker"), {
    status: 200,
    text: JSON.stringify({
      valid: [alphaRow, betaRow],
      invalid: [],
      lastUsed: null,
    }),
  });
});

test("GET /playbooks/picker answers 200 with the remembered lastUsed name from the held config", async () => {
  writeValidPair();
  setOrchestrationConfig({ linearApiKey: "", lastUsedPlaybook: "Beta" });
  try {
    assert.deepEqual(await call("GET", "/playbooks/picker"), {
      status: 200,
      text: JSON.stringify({
        valid: [alphaRow, betaRow],
        invalid: [],
        lastUsed: "Beta",
      }),
    });
  } finally {
    setOrchestrationConfig({ linearApiKey: "" });
  }
  assert.deepEqual(await call("GET", "/playbooks/picker"), {
    status: 200,
    text: JSON.stringify({
      valid: [alphaRow, betaRow],
      invalid: [],
      lastUsed: null,
    }),
  });
});

test("GET /playbooks/picker answers 200 with each invalid file and its safe reason", async () => {
  const cases: [string, string[] | null, string, unknown][] = [
    [
      "broken",
      null,
      "No front matter.\n",
      { name: "broken", reason: "missing front-matter" },
    ],
    [
      "marker",
      ["name: Marker"],
      markerBody,
      { name: "Marker", reason: "contains a reserved marker" },
    ],
    ["empty", ["name: Empty"], "  \n", { name: "Empty", reason: "empty body" }],
    [
      "bad-review",
      ["name: Bad", "review: nobody"],
      validBody,
      {
        name: "Bad",
        reason: "invalid review value, use colleague, own or both",
      },
    ],
  ];
  for (const [slug, frontMatter, body, row] of cases) {
    fs.rmSync(playbooksDir, { recursive: true, force: true });
    writeValidPair();
    writePlaybook(slug, frontMatter, body);
    assert.deepEqual(
      await call("GET", "/playbooks/picker"),
      {
        status: 200,
        text: JSON.stringify({
          valid: [alphaRow, betaRow],
          invalid: [row],
          lastUsed: null,
        }),
      },
      slug,
    );
  }
});

test("GET /playbooks/picker?review= filters the review playbooks and answers 400 for an unknown value", async () => {
  writePlaybook("plain", ["name: Plain"], validBody);
  writePlaybook("own", ["name: Own", "review: own"], validBody);
  writePlaybook("both", ["name: Both", "review: both"], validBody);
  writePlaybook(
    "colleague",
    ["name: Colleague", "review: colleague"],
    validBody,
  );
  const row = (name: string, review?: string) => ({
    name,
    body: validBody,
    ...(review ? { review } : {}),
    slug: name.toLowerCase(),
  });
  const picker = (valid: unknown[]) => ({
    status: 200,
    text: JSON.stringify({ valid, invalid: [], lastUsed: null }),
  });
  assert.deepEqual(
    await call("GET", "/playbooks/picker?review=own"),
    picker([row("Both", "both"), row("Own", "own")]),
  );
  assert.deepEqual(
    await call("GET", "/playbooks/picker?review=colleague"),
    picker([row("Both", "both"), row("Colleague", "colleague")]),
  );
  assert.deepEqual(
    await call("GET", "/playbooks/picker"),
    picker([
      row("Both", "both"),
      row("Colleague", "colleague"),
      row("Own", "own"),
      row("Plain"),
    ]),
  );
  for (const query of ["?review=both", "?review=own&review=own"]) {
    assert.deepEqual(
      await call("GET", `/playbooks/picker${query}`),
      failure(400, "invalid review"),
      query,
    );
  }
});

test("POST /playbooks answers 200 with the trimmed name, the body and the slug", async () => {
  assert.deepEqual(
    await call("POST", "/playbooks", { name: "  Alpha  ", body: validBody }),
    {
      status: 200,
      text: JSON.stringify({
        playbook: { name: "Alpha", body: validBody, slug: "alpha" },
      }),
    },
  );
});

test("POST /playbooks answers 400 and validates the name first, then the body", async () => {
  const cases: [unknown, string][] = [
    [undefined, "invalid-name"],
    [[], "invalid-name"],
    [{}, "invalid-name"],
    [{ name: 123, body: validBody }, "invalid-name"],
    [{ name: "", body: validBody }, "invalid-name"],
    [{ name: "   ", body: validBody }, "invalid-name"],
    [{ name: "x".repeat(81), body: validBody }, "invalid-name"],
    [{ name: "a\nb", body: validBody }, "invalid-name"],
    [{ name: "a\rb", body: validBody }, "invalid-name"],
    [{ name: 5, body: 5 }, "invalid-name"],
    [{ name: "Beta" }, "invalid-body"],
    [{ name: "Beta", body: 7 }, "invalid-body"],
    [{ name: "Beta", body: "x".repeat(262145) }, "invalid-body"],
    [{ name: "Beta", body: "é".repeat(131073) }, "invalid-body"],
    [{ name: "😀".repeat(41), body: validBody }, "invalid-name"],
    [{ name: "😀".repeat(41), body: 5 }, "invalid-name"],
  ];
  for (const [body, code] of cases) {
    assert.deepEqual(
      await call("POST", "/playbooks", body),
      failure(400, code),
      JSON.stringify(body)?.slice(0, 60),
    );
  }
});

test("POST /playbooks answers 200 at the exact name and body limits", async () => {
  const cases: [string, string, string][] = [
    ["n".repeat(80), "x".repeat(262144), "n".repeat(80)],
    ["😀".repeat(40), validBody, "playbook"],
    ["Multibyte", "é".repeat(131072), "multibyte"],
  ];
  for (const [name, body, slug] of cases) {
    assert.deepEqual(await call("POST", "/playbooks", { name, body }), {
      status: 200,
      text: JSON.stringify({ playbook: { name, body, slug } }),
    });
  }
});

test("POST /playbooks answers 409 name-exists for a duplicate name in any case", async () => {
  await call("POST", "/playbooks", { name: "Alpha", body: validBody });
  for (const name of ["Alpha", "ALPHA"]) {
    assert.deepEqual(
      await call("POST", "/playbooks", { name, body: validBody }),
      failure(409, "name-exists"),
      name,
    );
  }
});

test("POST /playbooks answers 400 footgun for a body that carries the status marker", async () => {
  assert.deepEqual(
    await call("POST", "/playbooks", { name: "Footgun", body: markerBody }),
    failure(400, "footgun"),
  );
});

test("POST, PUT and DELETE answer 500 playbook-write-failed when the folder is read only", async () => {
  await call("POST", "/playbooks", { name: "Epsilon", body: validBody });
  fs.chmodSync(playbooksDir, 0o500);
  try {
    assert.deepEqual(
      await call("POST", "/playbooks", { name: "Zeta", body: validBody }),
      failure(500, "playbook-write-failed"),
    );
    assert.deepEqual(
      await call("PUT", "/playbooks/epsilon", {
        name: "Epsilon",
        body: "Changed.\n",
      }),
      failure(500, "playbook-write-failed"),
    );
    assert.deepEqual(
      await call("DELETE", "/playbooks/epsilon"),
      failure(500, "playbook-write-failed"),
    );
  } finally {
    fs.chmodSync(playbooksDir, 0o700);
  }
});

test("PUT /playbooks/:slug answers 200 with the new name and slug and keeps the stored front matter", async () => {
  writePlaybook(
    "gamma",
    ["name: Gamma", "when: Big work.", "tags: one", "review: own"],
    validBody,
  );
  assert.deepEqual(
    await call("PUT", "/playbooks/gamma", {
      name: "Gamma Two",
      body: "Changed.\n",
    }),
    {
      status: 200,
      text: JSON.stringify({
        playbook: {
          name: "Gamma Two",
          body: "Changed.\n",
          when: "Big work.",
          tags: ["one"],
          review: "own",
          slug: "gamma-two",
        },
      }),
    },
  );
  assert.equal(fs.existsSync(path.join(playbooksDir, "gamma.md")), false);
});

test("PUT /playbooks/:slug answers each error with its status and code", async () => {
  await call("POST", "/playbooks", { name: "Alpha", body: validBody });
  await call("POST", "/playbooks", { name: "Gamma", body: validBody });
  const cases: [string, unknown, number, string][] = [
    ["Bad_Slug", { name: "X", body: validBody }, 400, "invalid-slug"],
    ["-lead", { name: "X", body: validBody }, 400, "invalid-slug"],
    ["Bad_Slug", { name: "", body: 5 }, 400, "invalid-slug"],
    ["gamma", { name: "", body: validBody }, 400, "invalid-name"],
    ["gamma", { name: "Gamma" }, 400, "invalid-body"],
    ["missing", { name: "X" }, 400, "invalid-body"],
    ["missing", { name: "X", body: validBody }, 404, "not-found"],
    ["missing", { name: "X", body: markerBody }, 404, "not-found"],
    ["gamma", { name: "Alpha", body: validBody }, 409, "name-exists"],
    ["gamma", { name: "alpha", body: validBody }, 409, "name-exists"],
    ["gamma", { name: "Alpha", body: markerBody }, 400, "footgun"],
    ["gamma", { name: "Gamma", body: markerBody }, 400, "footgun"],
  ];
  for (const [slug, body, status, code] of cases) {
    assert.deepEqual(
      await call("PUT", `/playbooks/${slug}`, body),
      failure(status, code),
      `${slug} ${JSON.stringify(body)}`,
    );
  }
});

test("DELETE /playbooks/:slug answers 400 invalid-slug, 404 not-found and 200 ok", async () => {
  assert.deepEqual(
    await call("DELETE", "/playbooks/Bad_Slug"),
    failure(400, "invalid-slug"),
  );
  assert.deepEqual(
    await call("DELETE", "/playbooks/missing"),
    failure(404, "not-found"),
  );
  await call("POST", "/playbooks", { name: "Delta", body: validBody });
  assert.deepEqual(await call("DELETE", "/playbooks/delta"), {
    status: 200,
    text: '{"ok":true}',
  });
  assert.deepEqual(
    await call("DELETE", "/playbooks/delta"),
    failure(404, "not-found"),
  );
});

test("POST /playbooks/generate answers 400 and validates the direction first, then the sources", async () => {
  const cases: [unknown, string][] = [
    [undefined, "invalid-direction"],
    [{}, "invalid-direction"],
    [{ direction: 5 }, "invalid-direction"],
    [{ direction: "   " }, "invalid-direction"],
    [{ direction: "x".repeat(10001) }, "invalid-direction"],
    [{ direction: "😀".repeat(5001) }, "invalid-direction"],
    [{ direction: "Write one", sourcePaths: null }, "invalid-sources"],
    [{ direction: "", sourcePaths: 5 }, "invalid-direction"],
    [{ direction: "Write one", sourcePaths: "a" }, "invalid-sources"],
    [{ direction: "Write one", sourcePaths: [1] }, "invalid-sources"],
    [
      { direction: "Write one", sourcePaths: Array(9).fill("a") },
      "invalid-sources",
    ],
  ];
  for (const [body, code] of cases) {
    assert.deepEqual(
      await call("POST", "/playbooks/generate", body),
      failure(400, code),
      JSON.stringify(body)?.slice(0, 60),
    );
  }
});

test("POST /playbooks/generate answers 200 with the draft at the exact limits", async () => {
  process.env.PLAYBOOK_STUB_MODE = "answer";
  const source = path.join(env.home, "notes.md");
  fs.writeFileSync(source, "Some notes.\n");
  assert.deepEqual(
    await call("POST", "/playbooks/generate", {
      direction: "x".repeat(10000),
      sourcePaths: Array(8).fill(source),
    }),
    { status: 200, text: '{"draft":"Stub draft"}' },
  );
  assert.deepEqual(
    await call("POST", "/playbooks/generate", { direction: "Write one" }),
    { status: 200, text: '{"draft":"Stub draft"}' },
  );
});

test("POST /playbooks/generate answers 400 source-unreadable for a source outside the home folder", async () => {
  process.env.PLAYBOOK_STUB_MODE = "answer";
  assert.deepEqual(
    await call("POST", "/playbooks/generate", {
      direction: "Write one",
      sourcePaths: ["/etc/hosts"],
    }),
    failure(400, "source-unreadable"),
  );
});

test("POST /playbooks/generate answers 502 generate-failed when the model run fails or is empty", async () => {
  for (const mode of ["fail", "empty"]) {
    process.env.PLAYBOOK_STUB_MODE = mode;
    assert.deepEqual(
      await call("POST", "/playbooks/generate", { direction: "Write one" }),
      failure(502, "generate-failed"),
      mode,
    );
  }
});

test("POST /playbooks/generate answers 409 generate-in-progress while a run is in flight", async () => {
  process.env.PLAYBOOK_STUB_MODE = "sleep";
  const first = call("POST", "/playbooks/generate", { direction: "First" });
  await waitFor(
    () =>
      Promise.resolve(
        fs.existsSync(pidFile) &&
          fs.readFileSync(pidFile, "utf8").trim() !== "",
      ),
    5000,
    "stub pid file",
  );
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  assert.ok(pid > 0);
  try {
    assert.deepEqual(
      await call("POST", "/playbooks/generate", { direction: "Second" }),
      failure(409, "generate-in-progress"),
    );
    assert.deepEqual(
      await call("POST", "/playbooks/generate", { direction: "   " }),
      failure(400, "invalid-direction"),
    );
    assert.deepEqual(
      await call("POST", "/playbooks/generate", {
        direction: "Second",
        sourcePaths: "a",
      }),
      failure(400, "invalid-sources"),
    );
  } finally {
    process.kill(pid, "SIGKILL");
  }
  assert.deepEqual(await first, failure(502, "generate-failed"));
  process.env.PLAYBOOK_STUB_MODE = "answer";
  assert.deepEqual(
    await call("POST", "/playbooks/generate", { direction: "Third" }),
    { status: 200, text: '{"draft":"Stub draft"}' },
  );
});
