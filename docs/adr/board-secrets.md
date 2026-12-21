# Separate stored credentials from client state

Status: accepted

## Context

Live sessions continue across server restarts.
The server needs the hook token to authenticate their requests after a restart.

## Decision

Bootstrap supplies the release function because the store cannot import services.
Read the target session's token before clearing it.
Release its registration and its own activity limits together.
Clear the routing time so a new session must prove hook traffic.
Only the active session can clear the card's routing time.
Keep the conversation ID after a crash because the transcript survives.
Use the full snapshot only for storage.

Rebuild the token registry from stored tokens.
Keep `~/.dispatch` at mode 700.
Remove tokens from the card and all sessions before REST reads or SSE delivery.
Clear the registration with the session fields.
Keep the tunnel passphrase in memory only.
Send it on the live tunnel frame.
Never save it to disk.
Check a replacement key before saving it.
Let a disconnect during verification take precedence.
Keep the Linear key in configuration and use the vault or CLI login for GitHub.
Never echo a key in an error.
Validate each path segment before a GitHub request.
Exclude raw provider bodies.
Check the image allowlist again on the server because a caller can bypass the browser.
End a failed response if streaming has started.
Keep the profile out of snapshots and event streams.
Keep vault values and previous values in separate files at mode 0600.
Never list either file or load previous values in the runner.
Write names and purposes only to the schema.
Read the standalone vault files only for import.

## Consequences

Keep secrets out of the append-only activity log and terminal and start diagnostics.
Use `spawn` for a ttyd start failure or readiness timeout.
Use `died` for an exit during tracking.
Send editor availability flags without executable paths.
Exclude the Linear key from poll data.
Report transport failure separately from stale data.
The client checks whether the data age exceeds twice the poll interval.

Code: `src/shared/types.ts` (`BoardSnapshot`, `Card.hookToken`, `Session.hookToken`, `ActivityEvent`, `TerminalError.stderr`, `StartError.stderr`, `TunnelState`),
`src/server/store/board.store.ts` (`setHookTokenReleaser`, `clearHookToken`, `persistSnapshot`),
`src/server/routes/connection.route.ts` (`connectionRouter`),
`src/server/routes/github.route.ts` (`githubRouter`),
`src/server/routes/images.route.ts` (`imagesRouter`),
`src/server/routes/profile.route.ts` (`profileRouter`),
`src/server/shared/config/hook-settings.ts` (`vaultSettingsJson`).
