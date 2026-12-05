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
- Known limit: the session has no GitHub credential in its environment, but it runs with the permission bypass. A prompt-injected session can still read the gh login file or the keychain. A sandbox that hides the home directory and the keychain is a follow-up. Do not review a pull request that you do not trust until that follow-up ships.
- Only Dispatch posts, and only after the user confirms.

Dispatch also stops a session at its cost cap. You set the cap when you start the review.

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
