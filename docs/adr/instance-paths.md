# Separate instance files from user files

Status: accepted

## Context

An override lets a second instance start without using the live data folder.

## Decision

Keep the Claude configuration in the user home folder.
Use absolute hook paths because settings cannot depend on shell expansion.
Keep the session layer separate from the home settings.
Keep the LaunchAgent file in the folder that launchd scans.
Preserve the logs at uninstall.
Keep the original VAPID key pair.
A browser binds its subscription to the public key bytes.

## Consequences

A new key pair causes existing subscriptions to fail on the next send.

Code: `src/server/shared/config/paths.ts` (`VAPID_KEYS_PATH`, `HOOK_SCRIPT_PATH`, `HOOK_SETTINGS_PATH`, `SERVICE_PLIST_PATH`, `SERVICE_LOG_PATH`).
