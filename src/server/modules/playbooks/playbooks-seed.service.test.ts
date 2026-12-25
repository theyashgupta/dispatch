import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { seedPlaybooks, loadPlaybooks, hasDispatchMarker } =
  await import("./playbooks.service.js");
after(() => env.cleanup());

const playbooksDir = path.join(env.dispatchDir, "playbooks");
const fixture = (name: string): string =>
  fs.readFileSync(
    path.join(
      import.meta.dirname,
      "../../test-support/fixtures/playbooks",
      name,
    ),
    "utf8",
  );
const OLD_RELEASE_WORKFLOW = `## Workflow
Read the release card first: it names the next version, the bump, the repository, the base, the features, the pull requests and the ship rights.
1. On the session branch, run npm pkg set version=<version> with the card version, run npm install so the lock file takes the same version, run the check command, and commit chore(release): v<version>.
2. Draft the release notes with the release-notes skill: the user problem first, then the limits and the upgrade notes.
3. Record the demo with the record-flow skill and make the GIF and the MP4.
4. Never push, tag or open a pull request yourself. End with the DONE status line.
After the orchestrator tells you the bump pull request merged, it also names the current ship rights of the board. Use the ship rights in that message, not the ones in the card.
5. When the message says ship rights merge, create the draft release, upload the GIF and the MP4, add the inline player, publish the release (the Publish workflow publishes to npm), and end with the DONE status line.
6. Else end with the NEEDS_INPUT status line and ask the user to publish.
Never publish by hand and never use a token. When the Publish workflow fails, or when a skill asks for the approval of a person, end with the NEEDS_INPUT status line.
Never read an env file or a vault.`;
const sha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");
const read = (slug: string): string =>
  fs.readFileSync(path.join(playbooksDir, `${slug}.md`), "utf8");
const write = (slug: string, text: string): void =>
  fs.writeFileSync(path.join(playbooksDir, `${slug}.md`), text);

const tombstone = path.join(playbooksDir, ".seeded.json");
const seededSlugs = (): string[] =>
  JSON.parse(fs.readFileSync(tombstone, "utf8")) as string[];

await seedPlaybooks();
const all = await loadPlaybooks();
const releaseSeed = read("release");
const previousRelease = releaseSeed.replace(
  /\n5\. [\s\S]*$/,
  `
5. When the user tells you that the bump pull request merged and asks you to publish, create the draft release, upload the GIF and the MP4, add the inline player, publish the release (the Publish workflow publishes to npm), and end with the DONE status line.
6. Else end with the NEEDS_INPUT status line and ask the user to publish.
Never publish by hand and never use a token. When the Publish workflow fails, or when a skill asks for the approval of a person, end with the NEEDS_INPUT status line.
Never read an env file or a vault.`,
);
const releaseChecks =
  "If the repository limits checks in a card session, run only the permitted checks and the changed test files. Otherwise, run the check command. If you did not run the full check, tell the user that CI of the bump pull request must pass before the merge.";
const oldRelease = releaseSeed
  .replace(
    /^when: .*$/m,
    "when: One release card from release_prep. Bump the version, draft the notes, record the demo, then publish after the bump merges.",
  )
  .replace(/## Workflow\n[\s\S]*$/, OLD_RELEASE_WORKFLOW);

const REMOVED_SLUGS = ["board-orchestrator", "prd-ralph-loop", "roadmap-loop"];

void test("the seed writes four playbooks and none of the removed ones", () => {
  assert.deepEqual(all.map((p) => p.slug).sort(), [
    "gsd",
    "release",
    "superpowers",
    "write-code-directly",
  ]);
  for (const slug of REMOVED_SLUGS) {
    assert.equal(
      all.some((p) => p.slug === slug),
      false,
      slug,
    );
  }
});

void test("each seeded playbook has a non-empty when", () => {
  for (const p of all) assert.ok(p.when && p.when.length > 0, p.name);
});

void test("the seed no longer writes the Review a pull request playbook", () => {
  assert.equal(
    all.some((p) => p.slug === "review-pull-request"),
    false,
  );
});

void test("the Release seed has a when line and the release steps", () => {
  const releases = all.filter((p) => p.slug === "release");
  assert.equal(releases.length, 1);
  const release = releases[0];
  assert.equal(release.name, "Release");
  assert.ok(release.when && release.when.length > 0);
  for (const part of [
    "release-notes",
    "record-flow",
    "inline player",
    "npm pkg set version=",
    releaseChecks,
    "chore(release): v",
    "NEEDS_INPUT status line",
    "ship the bump pull request",
    "Never publish by hand and never use a token",
    "approval of a person",
    "Never read an env file or a vault",
  ]) {
    assert.ok(release.body.includes(part), part);
  }
  assert.equal(hasDispatchMarker(release.body), false);
  assert.equal(hasDispatchMarker(release.when ?? ""), false);
  assert.doesNotMatch(release.body, /\u2014/);
  assert.equal(release.body.includes("-".repeat(2)), false);
  for (const secret of ["NPM_TOKEN", "GITHUB_TOKEN", "values.env", ".env"]) {
    assert.equal(release.body.includes(secret), false, secret);
  }
  for (const gone of ["release_prep", "orchestrator", "ship rights"]) {
    assert.equal(`${release.when} ${release.body}`.includes(gone), false, gone);
  }
});

void test("Release checks the tag push and the publish job before npm", () => {
  assert.doesNotMatch(releaseSeed, /When the Publish workflow fails/);
  assert.match(releaseSeed, /gh run list -w Publish -b <tag> -e push -L 1/);
  assert.match(
    releaseSeed,
    /If the list is empty or the command fails, retry for about 5 minutes\. If there is still no run, go to step 7\./,
  );
  assert.match(
    releaseSeed,
    /Wait up to about 30 minutes for the run to finish\. If it times out, go to step 7\./,
  );
  assert.match(
    releaseSeed,
    /gh run view <run-id>.*job named publish\. If that job is missing, go to step 7\./,
  );
  assert.match(
    releaseSeed,
    /publish job succeeds.*even if the run shows failure\. Do not rerun the workflow/,
  );
  assert.match(releaseSeed, /package name from package\.json/);
  assert.match(
    releaseSeed,
    /npm view <package>@<version> version.*about 2 minutes/,
  );
  assert.doesNotMatch(releaseSeed.split("npm view")[0], /DONE/);
});

void test("Release reports each publish outcome after checking npm", () => {
  const [check, missing] = releaseSeed.split(
    "If the version is still missing, end with the NEEDS_INPUT status line.",
  );
  assert.ok(missing);
  const outcomes: [string, string, RegExp][] = [
    [
      "npm has the version for any job result",
      check,
      /End with the DONE status line only when npm has that exact version\./,
    ],
    [
      "job finished without success",
      missing,
      /Report a publish failure only if the publish job finished without success\./,
    ],
    [
      "job succeeded",
      missing,
      /If the job succeeded, report that npm does not show the version yet\./,
    ],
    ["no run", missing, /result is unknown and say why.*no run/],
    ["timeout", missing, /result is unknown and say why.*the wait timed out/],
    [
      "missing job",
      missing,
      /result is unknown and say why.*the publish job was missing/,
    ],
  ];
  for (const [outcome, text, rule] of outcomes) {
    assert.match(text, rule, outcome);
  }
  assert.doesNotMatch(missing, /DONE/);
});

void test("the Release seed that stopped on workflow failure upgrades once", async () => {
  assert.equal(
    sha256(previousRelease),
    "f739e7c2b63a2dc82c7e5d3c68eb484c756ee24c66893bfc90c9f44f3368f1d1",
  );
  const file = path.join(playbooksDir, "release.md");
  write("release", previousRelease);
  await seedPlaybooks();
  assert.equal(read("release"), releaseSeed);
  const upgraded = fs.statSync(file);
  assert.equal(upgraded.mode & 0o777, 0o600);
  await seedPlaybooks();
  assert.equal(fs.statSync(file).ino, upgraded.ino);
});

void test("a Release file of the orchestrator era is rewritten with the current seed", async () => {
  assert.equal(
    sha256(oldRelease),
    "18c03c4d6e9c9b5deec474de8857e9ef3eaa5280ac752ff2973292b4a147fbec",
  );
  write("release", oldRelease);
  await seedPlaybooks();
  assert.equal(read("release"), releaseSeed);
});

void test("the Release seed with an unconditional check upgrades", async () => {
  const previous = previousRelease
    .replace("then run npm install", "run npm install")
    .replace(
      `. ${releaseChecks} Commit`,
      ", run the check command, and commit",
    );
  assert.equal(
    sha256(previous),
    "3b600e8f5aaba6c6c395e9f0a85d6946d764aef405553b78d4c28357f005d6e8",
  );
  write("release", previous);
  await seedPlaybooks();
  assert.equal(read("release"), releaseSeed);
});

void test("an edited Release file stays after a second seed", async () => {
  const edited = "---\nname: Release\nwhen: Mine.\n---\nMy own release steps.";
  write("release", edited);
  await seedPlaybooks();
  assert.equal(read("release"), edited);
});

const ANALOGUE_RULE =
  "Every phase of the PRD, a review phase or a fix phase included, needs its own `## Phase <N>` section in analogues.md before its gate runs. Write this rule into the PRD.md. A gate stops on a missing section before any other check runs, and its message names the phase number and the analogues.md path.";
const prdV460 = fixture("prd-ralph-loop-v460.md").replace(
  "{double-hyphen}",
  "-".repeat(2),
);
const SEEDED_VERSIONS: [slug: string, text: string, hash: string][] = [
  [
    "board-orchestrator",
    fixture("board-orchestrator-v450.md"),
    "20ec6f18f070b4abd7a6677127bcd9955140bb7a465f6a08253e88772c75f057",
  ],
  [
    "prd-ralph-loop",
    prdV460,
    "4502b55abb166b936fdb7dcf8397ba5f6c0b833338804d15600426d4acf05fb6",
  ],
  [
    "prd-ralph-loop",
    `${prdV460}\n\n${ANALOGUE_RULE}`,
    "c16e38e64ef0e2657f29aeb6b62da85b817c50c22dfadd44e02b418bb127dd21",
  ],
  [
    "roadmap-loop",
    fixture("seed-roadmap-loop-v4100.md"),
    "0c1caf2c9704b9551fd4dfcfe9e1bbb30965c48c694584a71738542bd5d90d8e",
  ],
];

void test("a removed seed file of a seeded version is deleted and leaves the seed record", async () => {
  for (const [slug, text, hash] of SEEDED_VERSIONS) {
    assert.equal(sha256(text), hash, slug);
    fs.writeFileSync(tombstone, JSON.stringify([...seededSlugs(), slug]));
    write(slug, text);
    await seedPlaybooks();
    assert.equal(
      fs.existsSync(path.join(playbooksDir, `${slug}.md`)),
      false,
      slug,
    );
    assert.equal(seededSlugs().includes(slug), false, slug);
  }
});

void test("an edited removed seed file stays byte for byte as a user playbook", async () => {
  for (const [slug, text] of SEEDED_VERSIONS) {
    const edited = `${text}\nMy own extra line.\n`;
    write(slug, edited);
    await seedPlaybooks();
    assert.equal(read(slug), edited, slug);
    assert.ok(
      (await loadPlaybooks()).some((p) => p.slug === slug),
      slug,
    );
    fs.unlinkSync(path.join(playbooksDir, `${slug}.md`));
  }
});

void test("a user file at a seed slug before the first seed stays as it is", async () => {
  const mine = "---\nname: My GSD\n---\nMine.";
  fs.unlinkSync(path.join(playbooksDir, "gsd.md"));
  fs.writeFileSync(
    tombstone,
    JSON.stringify(seededSlugs().filter((s) => s !== "gsd")),
  );
  write("gsd", mine);
  await seedPlaybooks();
  assert.equal(read("gsd"), mine);
});

void test("a second seed call rewrites nothing", async () => {
  const names = fs.readdirSync(playbooksDir).filter((n) => n.endsWith(".md"));
  const before = names.map(
    (n) => fs.statSync(path.join(playbooksDir, n)).mtimeMs,
  );
  const contents = names.map((n) =>
    fs.readFileSync(path.join(playbooksDir, n), "utf8"),
  );
  await seedPlaybooks();
  assert.deepEqual(
    names.map((n) => fs.statSync(path.join(playbooksDir, n)).mtimeMs),
    before,
  );
  assert.deepEqual(
    names.map((n) => fs.readFileSync(path.join(playbooksDir, n), "utf8")),
    contents,
  );
});

void test("a retired seed file whose upgrade write fails does not reject the seed and logs a warning", async (t) => {
  if (process.getuid?.() === 0) {
    t.skip("root ignores directory permissions");
    return;
  }
  write("release", oldRelease);
  const warn = t.mock.method(console, "warn", () => undefined);
  fs.chmodSync(playbooksDir, 0o555);
  try {
    await seedPlaybooks();
  } finally {
    fs.chmodSync(playbooksDir, 0o700);
  }
  assert.equal(read("release"), oldRelease);
  const messages = warn.mock.calls.map((c) => String(c.arguments[0]));
  assert.equal(
    messages.filter((m) =>
      m.startsWith("[playbooks] could not upgrade seed release"),
    ).length,
    1,
  );
  await seedPlaybooks();
  assert.equal(read("release"), releaseSeed);
});

void test("a deleted Release file stays deleted after seeding", async () => {
  const file = path.join(playbooksDir, "release.md");
  fs.unlinkSync(file);
  await seedPlaybooks();
  assert.equal(fs.existsSync(file), false);
});
