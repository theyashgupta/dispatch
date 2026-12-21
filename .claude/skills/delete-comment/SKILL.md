---
name: delete-comment
description: Gives each comment of a file or a diff one class, and removes the comments that the class does not keep. Use when a change adds or edits a comment, when a file has too many comments, or when the comment density gate fails. Triggers are "delete comments", "clean the comments of this file", "comment audit", "comment-ratchet failed". Not for a lint error in a pragma, keep the pragma.
---

# Delete a comment

The rules are in `docs/standards/comments.md` and in the comment rule of `CLAUDE.md`.

## Step 1: list the comments

1. Run `git diff -U0 origin/main -- <paths>` for a diff. Read the whole file for a file.
2. Give each comment one class from the table in step 2.

## Step 2: class and action

| Class              | The comment                                                                                                                                                               | Action                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1 Pragma           | `eslint-disable`, `oxlint-disable`, `@ts-expect-error`, `@ts-ignore`, `prettier-ignore`, a coverage ignore, `/// <reference`, a shebang, `@vite-ignore`, a license header | Keep.                                                                             |
| 2 Reason           | A JSDoc on a function, method, hook, schema or validator that gives a reason that the code cannot show                                                                    | Keep. Make it short: one summary line, then `@remarks` with 3 sentences at most.  |
| 3 Tautology        | Says what the code says                                                                                                                                                   | Delete.                                                                           |
| 4 Stale            | Is not true now, or names a ticket, a phase or a plan                                                                                                                     | Delete.                                                                           |
| 5 Excuse           | A hack, a TODO or a "for now"                                                                                                                                             | Delete. Put the hack in one follow-up ticket for its group.                       |
| 6 Decision record  | A design reason that a short JSDoc cannot hold                                                                                                                            | Move it to `docs/adr/<slug>.md`. Leave one line: `See docs/adr/<slug>.md.`        |
| 7 Workaround guard | Guards a real workaround (a tool, browser or protocol quirk)                                                                                                              | Keep one line that names the cause, or a pointer to a record.                     |
| 8 Form not allowed | A `//` prose line, or a JSDoc on a React component, an interface, a type or a plain constant                                                                              | Use class 3 to 7. To keep the reason, move it to the nearest function as class 2. |

## Step 3: keep the whole reason

A comment that stays must be complete when a person reads it alone. Never cut these parts:

1. A consequence ("or the process stops", "so that X cannot reach Y").
2. A rule for the next change ("never use X", "do not reorder", "must run before Y").
3. A security or data-loss fact.
4. The subject of the sentence. "The warning" with no name of the warning is a fragment.

If the reason does not fit in one summary line and 3 sentences, use class 6. If the comment has none of these parts, delete it. Do not write a new claim. Trim the original words.

## Step 4: remove and prove

1. Edit only comments and `docs/adr`. A token that is not a comment must not change.
2. A gate can read a comment: an invariant id, a `@see docs/ARCHITECTURE.md#anchor`, an exemption reason. Keep it.
3. Run `npm run comment-ratchet`. The density (comment lines for each 100 code lines) must not be higher than the density in `scripts/comment-baseline.json`.
4. When the gate fails, delete a comment that restates the code, or move a long reason to `docs/adr`. Do not delete a reason to pass the gate.
5. When the gate passes with a lower density, run `node scripts/check-comment-ratchet.mjs --update` and commit the new baseline. The check run never writes the file.
6. Run `npm run doc-drift`, `npm run invariants` and `npm run lint`.
