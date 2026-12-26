# Contributing to Dispatch

Dispatch is young and shaped by one person's daily use. Contributions are welcome, especially Linux
support, other ticket sources, and other agent CLIs. This doc is how to work on it without surprises.

By contributing you agree to the [Code of Conduct](CODE_OF_CONDUCT.md), and that your work ships under
the [MIT License](LICENSE).

## Ways to help

- **File a bug.** Use the bug report form. A reliable repro is worth more than anything else.
- **Suggest a feature.** Use the feature form, or float it in [Discussions](https://github.com/theyashgupta/dispatch/discussions) first if it's open-ended.
- **Send a PR.** Small and focused merges fastest. For anything large, open an issue first so we agree on the shape before you build it.
- **Add tests.** Unit tests run on Node's built-in runner (`npm test`, `*.test.ts` next to the code). Coverage is thin and end-to-end tests are wide-open, welcome contributions. Pick any module and start.
- **Improve docs or triage.** Fixing a typo, clarifying the README, or reproducing an open bug all count. You don't have to write code to help.

## Finding something to work on

New here? Start with an issue that's already scoped for newcomers:

- [**Good first issues**](https://github.com/theyashgupta/dispatch/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22): small, self-contained, no deep codebase context needed.
- [**Help wanted**](https://github.com/theyashgupta/dispatch/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22): anything where an extra pair of hands is welcome.
- [**By area**](https://github.com/theyashgupta/dispatch/labels?q=area): browse the `area:*` labels (`area:linear`, `area:tmux`, `area:board`, `area:ui`, `area:worktree`) to find a subsystem you want to live in.

You don't need to ask for permission to start. Comment on the issue so others know it's taken, then open
a PR. For anything large or structural, open an issue first so we agree on the shape before you build it.

## Dev setup

Prerequisites and config are in the [README](README.md#getting-started): Node ≥ 22.22, `tmux`, `ttyd`,
`git`, and the `claude` CLI logged in. Then:

```bash
git clone https://github.com/theyashgupta/dispatch.git
cd dispatch
npm install
npm run dev
```

The first run lands on an in-browser setup screen: paste your Linear key there and confirm the prereq
checklist — no config file to hand-edit, no restart. Dispatch is localhost only: everything binds to
`127.0.0.1` and there is no auth layer. Don't develop against a network-exposed instance.

## The check gate

Everything is gated by one command:

```bash
npm run check
```

It runs, in order:

| Step        | Command                                 | What it enforces                                                 |
| ----------- | --------------------------------------- | ---------------------------------------------------------------- |
| Format      | `oxfmt --check`                         | Consistent formatting (`npm run format` to fix)                  |
| Lint        | `oxlint`, then `eslint src`             | Style and module-boundary rules (`npm run lint:fix`)             |
| Types       | `tsgo --noEmit` (root and `src/web`)    | Strict TypeScript, no `any` escapes                              |
| Dead code   | `knip`                                  | No unused exports, deps, or files                                |
| Replay gate | `tsx scripts/replay-watcher.ts --check` | Watcher decisions still match the recorded golden, byte for byte |
| Tests       | `npm test`                              | Unit suites under `src/**/*.test.ts` on `node:test` via `tsx`    |

CI runs the same command on every PR. CI then also runs `npm run lint:typed` (`oxlint --type-aware`, the oxlint rules plus
the type-aware rules) and `npm run typecheck:tsc` (the `tsc` typecheck). These two steps build a full
TypeScript program, so `npm run check` does not run them. Run `npm run lint:typed` before you push if
you changed async code or `any` types.

## How we verify today

Dispatch doesn't have a test suite yet. The focus so far has been getting the core to production quality,
so tests haven't been written. They're wanted, though, and adding them is one of the most useful things
you can contribute. Until that suite exists, behavior is held in place by:

- **The replay gate.** 16 recorded watcher fixtures (`scripts/replay-fixtures/`) diffed byte for byte
  against their golden decisions. This is what catches a silent watcher regression.
- **The invariant checker.** 122 documented cross-module invariants (`scripts/check-invariants.mjs`),
  each with a durable home in a JSDoc block or `docs/ARCHITECTURE.md`, machine-verified.
- **Strict TypeScript and lint**, gated above.
- **The running app.** The pieces that matter (tmux, ttyd, real Claude sessions) get exercised by
  actually running Dispatch.

So today a PR proves itself two ways: `npm run check` is green, and you've run the change against the
live app and can describe what you saw. The PR template asks for both.

**Adding tests?** Even better. Drop a `<name>.test.ts` next to the module using `node:test` and
`node:assert/strict` (no extra dependency; `npm test` runs every `src/**/*.test.ts` through `tsx`).
Start with whatever module you know best. A small focused test PR is easier to review than a sweeping one.

### If you change watcher decision logic

The replay gate will fail, because you changed a decision it froze. When the new behavior is what you
intend, re-record the golden and commit it:

```bash
tsx scripts/replay-watcher.ts --record
```

Review the golden diff before committing. It _is_ your change's behavioral footprint. If the diff
surprises you, that's a bug, not a re-record.

### If you add or change an invariant

Give it a durable home: a JSDoc block in `src/**` or a line in `docs/ARCHITECTURE.md`. A bare `//` body
comment doesn't count. Then run `npm run check`. The replay gate step won't complain, but the invariant
audit will if an ID is homeless.

## Releasing

Maintainer-only. Dispatch ships to npm as the public scoped package `@theyashgupta/dispatch`; a version
tag triggers the publish.

**One-time setup.** The publish uses npm trusted publishing with the OIDC identity of the workflow. It needs
no token and no repository secret. On npm, the package must have a trusted publisher entry for GitHub
Actions, with the repository `theyashgupta/dispatch` and the workflow file `publish.yml`. The package
publishes as public through `publishConfig.access` in `package.json` and `--access public` on the command.

**Per release.**

1. Verify locally before tagging. Outside a card session, `npm run check` must pass.
   In a card session, follow `docs/standards/card-checks.md`.
   Then run `npm run build && npm pack --dry-run`. The
   tarball must be `dist/**` + `README.md` + `LICENSE` + `package.json` and nothing from `src/`,
   `.planning/`, or `docs/`. Optionally clean-room smoke it: `npm i <tgz> --omit=dev` in a temp dir and run
   `dispatch --version`.
2. Bump `version` in `package.json`, commit.
3. Publish the release through the release-notes skill (see below). Publishing the draft release creates
   the `vX.Y.Z` tag. Do not tag by hand.
4. The [`publish.yml`](.github/workflows/publish.yml) workflow fires on the `v*` tag. It runs
   `npm ci --ignore-scripts` and `npm run build`, checks that the calendar helper is in the build, and runs
   `npm publish --access public`. Pushing to `main` or creating the tag file alone does not publish. Only a
   pushed tag does. When the run finishes, check the `publish` job. If the job result is `success`,
   the publish succeeded even if the run conclusion is `failure`. In this case, do not rerun the workflow.
   The “Re-run failed jobs” option also runs `publish` again. npm rejects a version that already exists.
   For any other job result, check npm before you report a failure. Use
   `npm view @theyashgupta/dispatch@<version> version` to confirm the exact version.
   Allow about 2 minutes for the version to appear.
   The publish failed only if npm does not have that version.

The milestone number equals the public release tag.

npm makes the build provenance of each release from the workflow identity. The workflow needs no
`--provenance` flag.

### Release notes and the changelog

- Publish every release through the release-notes skill at `.claude/skills/release-notes/SKILL.md`,
  never by hand. Any Claude agent in this repository loads it as a project skill.
- The skill writes the notes, records the demo, and writes the changelog entry that the Dispatch site
  shows.
- When the release is published, `.github/workflows/changelog-sync.yml` sends the `release-published`
  event to `theyashgupta/dispatch-site`, and the site redeploys.
- The workflow needs the repository secret `SITE_DEPLOY_TOKEN`: a fine-grained token with Contents write
  on `dispatch-site`. Without the secret, the job prints one line and skips.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/), lowercase, imperative, no trailing period:

```
feat: add github issues poller
fix: keep card in place when a manual drag races a DONE marker
docs: clarify ttyd install on linux
```

Types: `feat`, `fix`, `refactor`, `test`, `chore`, `perf`, `docs`, `ci`, `style`, `build`. Keep the
subject under 72 characters, and put the why in a body paragraph if it needs one.

## Opening a PR

1. Branch off `main`.
2. Make the change; keep it focused.
3. Run `npm run check` until it's green.
4. Run it against the live app and note what you verified.
5. Open the PR and fill in the template. Link the issue it closes.

CI must pass before merge. Review is by the maintainer, so expect questions, especially on anything that
touches the watcher, the mutation queue, or the localhost security boundary.

## AI-assisted contributions

Dispatch is built with agents, so using one to help write a PR is completely fine. That's the whole
point of the tool. Two conditions. You understand and stand behind every line you submit, as if you'd
typed it yourself. And the PR is _yours_, not an autonomous agent's dropped over the wall. PRs that are
clearly unreviewed agent output (wrong-shaped changes, invented APIs, `npm run check` never run) get
closed without much ceremony. Bring judgment, not just generation.

## Code style

The conventions that matter are written down in [`docs/standards/`](docs/standards/): backend design,
the [frontend architecture](docs/standards/frontend-architecture.md) (the module layers and the shadcn rule), the frontend design system, folder structure, and how we comment. Match the surrounding code, and skim
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before changing anything structural.

## Scope

Dispatch is one user, one machine, localhost only. That's the design, not a limitation to fix. PRs that
turn it into a multi-user or hosted service are out of scope. Changes to the core Linear, tmux, and
worktree integration model should be discussed in an issue first. Everything else is fair game.
