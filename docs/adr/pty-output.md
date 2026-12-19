# Strip synchronized output markers without losing terminal bytes

Status: accepted

## Context

The markers cause tmux to repaint the pane.
Reads can split a marker.
A signal can interrupt a write after a partial transfer.

## Decision

Run Python with a time limit before installation.
The macOS stub can prompt for installation and block boot.
Remove the shim if the probe fails because file presence enables the wrapper.
Retry short writes.
Retain up to seven prefix bytes across reads.
Flush them at end of input.
Flush idle prefixes after a delay longer than the split test gap of 200 ms.

## Consequences

A split DECRQM probe can otherwise block the child while it waits for a reply.
An early flush can pass part of a marker.
A lost write can corrupt the next escape sequence.

Code: `src/server/bootstrap/pty-shim-setup.ts` (`installPtyShim`),
`src/server/shared/tmux/tmux.ts` (`wrapWithPtyShim`).
