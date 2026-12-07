---
name: Roadmap Loop
when: Two or more related tickets with an order or shared files, or any ticket that spans server, web and docs across modules.
---
## Extra direction
{extra}

## Workflow
Use this playbook for one feature that spans several related tickets and runs end to end as one stack. Read every ticket above, with its description and comments, first.

Part 1, planning:
1. Run the write-roadmap skill on the whole ticket group. It verifies claims against the code, grills the unknowns and the unit cut, then writes the roadmap. Stop for roadmap approval.
2. After the approval, for each unit in order: run grill-me scoped to that unit, then write-prd for that unit. Decision ids go to .roadmap/<slug>/decisions.md, and every id must appear in the PRD of its unit.

Part 2, execution:
3. Run the roadmap-loop skill on the roadmap. It executes every unit through the ralph-loop per-phase flow, audits each unit with readiness-audit, records deviations in changed-decisions.md and deferrals in todo.md, and commits each unit to a stacked local branch.
4. Never push, tag, open a PR or merge. On completion, hand back with the end-of-run report.