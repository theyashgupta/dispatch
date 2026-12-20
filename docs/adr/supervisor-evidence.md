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

## Consequences

A quiet session need not show work while the idle check runs again.

Code: `src/server/modules/providers/utils/claude-supervisor-state.ts` (`detectState`, `initialMemory`).
