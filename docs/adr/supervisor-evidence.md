# Require evidence for supervisor actions

Status: accepted

## Context

One text match can indicate the wrong state.
A held question shows a normal input box.

## Decision

Require the engine file for handoff and the progress model for completion.
Check the hook for a held question.
Require two matching captures for a dialog.
Require three equal samples 60 seconds apart for idle.
Keep the detection memory for the next call.
Hold the stored state after restart while the pane stays the same.

Require a DONE line before closing a completed roadmap.
Work can continue after the promise.
Prompt once per unit and phase.
Request input on the next stop.
Relaunch once after a freeze in that phase.
After a second freeze, wait for manual retry.
Release a failed resume on activity or a confirmed idle prompt.
A frozen sample releases only a `supervisor_gave_up` hold.
Release a budget hold only on session loss or a shell prompt.

## Consequences

A quiet session need not show work while the idle check runs again.

Code: `src/server/modules/providers/utils/claude-supervisor-state.ts` (`detectState`, `initialMemory`),
`src/server/services/domain/supervisor-plan.ts` (`holdsNeedsInput`, `planActions`, `planFrozenRelaunch`).
