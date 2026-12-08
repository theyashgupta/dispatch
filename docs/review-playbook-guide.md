# How to write a review playbook for Dispatch

A review playbook tells a Claude session how to review one pull request. You start the review from the **Pull requests** tab. Dispatch starts the session, gives it the playbook, reads the findings that the session writes, and shows them to you. You choose the findings to post. Only Dispatch posts them, and only after you confirm.

This page is the full contract. A playbook that follows it needs no change to Dispatch.

## Where the file lives

Put each playbook in its own file: `~/.dispatch/playbooks/<slug>.md`.

- The slug is the file name without `.md`. Use lowercase letters, digits and hyphens.
- Dispatch reads the folder again each time it shows a picker. You do not restart Dispatch after an edit.

## Front matter

The file starts with front matter. Line 1 is `---`. Each next line is one `key: value` pair. A line with only `---` closes the front matter. The playbook body starts on the next line.

- `name`: required. The name that the picker shows. It must not be empty.
- `when`: optional. One line that tells when to use the playbook. Keep it at 300 characters or less.
- `tags`: optional. A list of tags, separated by commas.
- `review`: required for a review playbook. The value is `colleague`, `own` or `both`.

The `review` key sets where the playbook shows:

- `colleague`: the picker shows it for a pull request of another author.
- `own`: the picker shows it for your own pull request.
- `both`: the picker shows it for all pull requests.

A playbook without `review` is a ticket playbook. The **Pull requests** picker does not show it.

Write each value on one line. Do not use YAML lists or multi line values.

## The body and the `{extra}` placeholder

The body is plain markdown. Write your review instructions in it. Put the text `{extra}` in the body one time.

Before Dispatch sends the body to the session, it replaces `{extra}` with the Review context block. The block contains:

- The repository, as `owner/repo`.
- The pull request number.
- The head SHA that the session reviews.
- The author of the pull request.
- The `isMine` flag. It is `true` when you are the author.
- The worktree path. The pull request head is checked out there.
- The path of `context.json`. This file holds the pull request data and the review comments that are already on the pull request. Its keys are `repo`, `number`, `headSha`, `author`, `isMine`, `worktreePath`, `findingsPath` and `reviewComments`.
- The path of `findings.json`. The session writes its findings to this file.
- The rules in the section "Rules for the session" below.

Do not write `DISPATCH_STATUS:` in the body or in `when`. Dispatch rejects a playbook that contains it.

## The findings file

The session writes `findings.json` at the path in the Review context block. The file is one JSON object. This example shows each field:

```json
{
  "version": 1,
  "headSha": "3f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39",
  "status": "running",
  "summary": "Two functions take too many parameters.",
  "findings": [
    {
      "id": "f1",
      "file": "src/server/report.ts",
      "line": 42,
      "severity": "should-fix",
      "comment": "buildReport takes five parameters. Pass one options object.",
      "reason": "A call with five positional arguments is easy to get wrong.",
      "state": "open"
    }
  ]
}
```

Top level fields:

- `version`: always the number `1`.
- `headSha`: the head SHA from the Review context block.
- `status`: `running` while the review continues. `done` when the review is complete.
- `summary`: optional. A short text for the body of the posted review.
- `findings`: a list of findings. An empty list is valid.

Fields of each finding:

- `id`: a text that identifies the finding. Use 1 to 200 characters. Use only letters, digits, dots, underscores, colons and hyphens. Dispatch refuses the file when an `id` has another character.
- `file`: the path of the file, relative to the repository root. The path must not contain control characters.
- `line`: a line number in that file at the head SHA. The first line is 1.
- `severity`: `blocker`, `should-fix` or `nit`.
- `comment`: the text that Dispatch posts.
- `reason`: why the finding is correct. Dispatch shows it to you. Dispatch does not post it.
- `state`: optional. `open` or `fixed`. Use it in a Run again.

Rules for the file:

- Keep each `id` the same each time you write the file again. Dispatch keeps your dismissals and edits by `id`.
- Write the complete file each time. You can write it in steps: first with `status` `running`, last with `status` `done`.
- Dispatch reads the file again after each change. When the file is not valid, Dispatch shows the error and keeps the last valid list.
- When `line` is in the diff of the pull request, Dispatch posts the finding as an inline comment. When `line` is outside the diff, Dispatch puts the finding in the review body.

## Rules for the session

Dispatch adds these rules to the Review context block. Write your playbook so that it obeys them:

- Work only in the worktree that the Review context block gives.
- Never run `git checkout`, `git switch`, `git stash` or `git reset` in another directory.
- The session has no GitHub credential. It must never post to GitHub. Read the pull request from the worktree and from `context.json`.
- Only Dispatch posts, and only after the user confirms.

Dispatch also stops a session at its cost cap. You set the cap when you start the review.

## The sandbox

Dispatch starts each review session in a macOS sandbox (`sandbox-exec`). The sandbox is the root process of the tmux pane, so each process that the session starts is in the sandbox too. When claude exits, the pane closes. No shell stays.

The session can write only to these places:

- The worktree. The session cannot write a `.git` entry anywhere in the worktree or replace the worktree folder.
- The `findings.json` file of each run in the review folder `~/.dispatch/reviews/<owner>__<repo>__<N>/`.
- Its own Claude config folder `claude-config` in the review folder. Its temp files go to `claude-config/tmp`. Dispatch deletes and builds this folder again at each start.

The session can read:

- The worktree.
- The git folder of the repository.
- The review folder.
- These entries of the Claude config folder of the account, read only: `settings.json`, `CLAUDE.md`, `agents`, `skills`, `commands`, `hooks`, `plugins`, `output-styles` and `statusline.sh`.
- The folder of the claude binary.
- Folders outside the home folder, such as `/opt/homebrew` and `/usr`. The session cannot write there.

The session cannot:

- Read or write the rest of the home folder. This includes `~/.config/gh`, `~/.ssh`, `~/.dispatch/vault`, the shell profile files and other Claude transcripts.
- Read the shared temp folders `/private/tmp` and `/private/var/folders`. These hold the files of other sessions.
- Use a macOS service. The sandbox denies every mach service, so the keychain, the preferences daemon, Shortcuts, the clipboard and the app launcher are closed.
- Read the memory of another process. The sandbox denies the task port of other processes, so tools such as `vmmap` and `heap` fail.
- Connect to a port on `127.0.0.1` or to a unix socket. This stops the session from using the Dispatch API, the tmux server and the SSH agent. DNS still works.
- Send Apple Events.

How claude logs in: Claude Code keeps its login in the keychain, and the sandbox blocks the keychain. Before the start, Dispatch reads the access token of the account from the keychain and gives it to the session in `CLAUDE_CODE_OAUTH_TOKEN`. Dispatch never gives the refresh token to the session. The session uses its own config folder `claude-config`, which links to the entries of the account above.

Limits:

- The access token does not renew in the sandbox. Dispatch refuses to start a review when the token expires in less than 30 minutes or has no expiry. A session that runs past the expiry stops answering. Start a new review.
- The session holds a Claude access token and has internet access. Tools that use the macOS certificate service, such as `/usr/bin/curl` over https, fail, because the sandbox denies every mach service.
- The session can read the command line and the environment of your other processes. macOS does not let a sandbox profile block this. These include the Claude tokens of other review sessions and the Dispatch hook tokens. Do not keep a GitHub token in the environment of a running process, for example an `export GH_TOKEN` in an open terminal or a `vault-run` command, while a review runs. A separate macOS user for review sessions would close this.
- A tool that is installed in the home folder can start, but it cannot read its own files there. For example, `node` from `nvm` runs, but `npm` fails. Write playbooks that read the code. Do not run the tests of the project.
- Hooks of your user settings that need the home folder or a local port fail in the session. The session continues.
- Review sessions run only on macOS. On another system the start fails.

## What the buttons send to the session

- **Ask**: Dispatch types `About finding <id> at <file>:<line>: ` into the prompt of the session. It does not press Enter. You type your question and send it.
- **Recheck**: Dispatch sends `Read the code of finding <id> at <file>:<line> again at head commit <sha>. Then keep, change or remove that finding in <findings path>. Keep the other findings as they are.` and presses Enter.
- **Spend cap**: at the cap Dispatch presses Escape once and marks the run Stopped at cap. When the user raises the cap, Dispatch sends `Continue the review where you stopped.`
- **Run again**: use it after new commits. Dispatch updates the worktree to the new head and starts a new run with a new `findings.json`. It tells the session the previous head SHA and the path of the previous findings file. The session copies each old finding into the new file with the same `id` and sets `state` to `open` or `fixed`. It adds each new finding with a new `id`.

## Steps, agents and skills

Dispatch does not assume one step or many steps. It does not assume agents or skills. The body can be one instruction or a list of steps. It can tell the session to use subagents or skills that are on your machine. Dispatch only needs the findings file.

## Example playbook

Save this text as `~/.dispatch/playbooks/review-long-functions.md`:

```markdown
---
name: Review long functions
when: A pull request that adds or changes functions.
review: both
---

{extra}

## Review

1. Read the changes of the pull request in the worktree.
2. Find each added function that is longer than 50 lines.
3. Write one finding for each function, with severity should-fix. Use the line of the function name. Write status running.
4. Check each finding again in the code. Remove a finding that is wrong.
5. Write the findings file with status done.
```
