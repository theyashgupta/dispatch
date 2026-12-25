# Security Policy

## Threat model (read this first)

Dispatch runs for one user and binds to loopback. Local access has no login. **A local
process can still make unauthenticated requests**, including requests to read vault values
or use a terminal. Browser checks cannot authenticate a process on the machine.

### Optional remote access

Enabling Remote starts a temporary Cloudflare tunnel. Treat the access code, QR link and
session cookie as secrets. Anyone with access to a remote session can operate the board
and use live terminals with the privileges of the local user. Only share access with
someone you trust with a shell.

- The tunnel must replace Host with the configured non-loopback sentinel. Dispatch
  checks remote writes and terminal WebSocket upgrades against the HTTPS origin of the
  live public tunnel. Missing, opaque and different origins fail. Forwarded headers do
  not establish trust. A QR link can still open as a GET without Origin.
- Never expose Dispatch through a proxy that rewrites Host to localhost. A public Origin
  with that Host fails the remote write and upgrade checks. With no Origin or a matching
  local Origin, a loopback Host can qualify for unauthenticated local access.
- The remote status response and tunnel events omit the code. Remote vault listings
  include names and filled state. Direct reads of current and previous values return 403. These limits do not isolate secrets from someone with terminal access.
- Web Push accepts supported Google, Mozilla, Apple and Microsoft service hosts over
  HTTPS. Delivery rechecks stored destinations and does not follow redirects. Disabling
  the tunnel, losing the tunnel or revoking its token invalidates session cookies and
  removes remote push subscriptions. Local subscriptions remain. Revocation cannot
  recall a notification already sent.

Please report failures of these boundaries, including unintended network exposure,
secret disclosure or actions triggered by untrusted content. The lack of a local login
is intentional.

If you're unsure which bucket something falls in, report it privately and we'll sort it out.

## Reporting a vulnerability

**Please report privately. Don't open a public issue.**

Use GitHub's private vulnerability reporting:
[**Report a vulnerability**](https://github.com/theyashgupta/dispatch/security/advisories/new).

If you can't use that, email **yashguptaab66@gmail.com** with "Dispatch security" in the subject.

Please include:

- What the issue is and the trust boundary it crosses.
- Steps to reproduce, ideally against a default localhost setup.
- The version or commit SHA (`git rev-parse --short HEAD`).

You'll get an acknowledgement within a few days, even if it's just "thanks, looking into it." This is a
solo-maintained project, so fixes are best effort, but security reports jump the queue, and the aim is
to resolve verified issues within about 90 days. Once a fix ships, you'll be credited in the advisory
unless you'd rather stay anonymous.

## Supported versions

Dispatch is pre-1.0 and moves fast. Only the latest `main` is supported, so please confirm an issue
against current `main` before reporting.
