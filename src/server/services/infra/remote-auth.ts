import { EventEmitter } from "node:events";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { WORDS } from "./remote-wordlist.js";

const WORD_COUNT = 4;

const SESSION_LABEL = "dispatch-remote-session-v1";

export const COOKIE_NAME = "dispatch_remote_session";

const MAX_CODE_LENGTH = 64;

const BURST_ALLOWANCE = 5;
const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 5 * 60_000;
const DECAY_WINDOW_MS = 15 * 60_000;

/**
 * The single live remote-access credential. SECURITY: null until {@link mintToken} is called —
 * every session check below collapses "feature never minted" and "feature disabled" into the
 * exact same fail-closed path as "wrong cookie/code," with no separate enabled/disabled branch
 * anywhere in this module.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
let currentToken: string | null = null;
export const remoteSessions = new EventEmitter();

let failureCount = 0;
let lastFailureAt = 0;
let blockedUntil = 0;

/** Pick {@link WORD_COUNT} words from the bundled EFF large wordlist. See docs/adr/remote-entry.md. */
export function mintPassphrase(): string {
  const words: string[] = [];
  for (let i = 0; i < WORD_COUNT; i++) {
    words.push(WORDS[randomInt(WORDS.length)]);
  }
  return words.join("-");
}

/** A crash can leave persisted subscriptions behind even when there is no in-memory token. */
export function mintToken(): string {
  clearToken();
  currentToken = mintPassphrase();
  return currentToken;
}

export function getCurrentToken(): string | null {
  return currentToken;
}

/** Invalidate the live credential. See docs/adr/remote-entry.md. */
export function clearToken(): void {
  currentToken = null;
  remoteSessions.emit("revoke");
}

/** Deterministic HMAC-SHA256 of a fixed label keyed by the live token. See docs/adr/remote-entry.md. */
export function signSessionValue(token: string): string {
  return createHmac("sha256", token).update(SESSION_LABEL).digest("base64url");
}

/** Hand-rolled `Cookie:` header parse. See docs/adr/remote-entry.md. */
export function parseCookie(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Whether the request carries a session cookie that verifies against the currently-live token.
 * SECURITY: returns false immediately when `currentToken == null` — fail-closed by construction,
 * not by an `if (enabled)` conditional a future refactor could invert. Buffer lengths are checked
 * before `crypto.timingSafeEqual`, which throws (rather than degrading) on a length mismatch.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export function hasValidSession(req: IncomingMessage): boolean {
  if (currentToken == null) return false;
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return false;
  const presented = parseCookie(cookieHeader, COOKIE_NAME);
  if (!presented) return false;
  const expected = Buffer.from(signSessionValue(currentToken));
  const actual = Buffer.from(presented);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/**
 * Constant-time credential check for a submitted code (GATE-04). SECURITY: a cheap shape guard
 * (bounded lowercase `[a-z-]` string) runs first purely for DoS/parse hardening, never as a
 * security boundary itself; the actual comparison is `crypto.timingSafeEqual` on length-checked,
 * equal-size buffers — never `===`/`includes`/`Buffer.compare` near a credential.
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export function verifyCode(submitted: string): boolean {
  if (currentToken == null) return false;
  if (submitted.length === 0 || submitted.length > MAX_CODE_LENGTH)
    return false;
  if (!/^[a-z-]+$/.test(submitted)) return false;
  const expected = Buffer.from(currentToken);
  const actual = Buffer.from(submitted);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/** Whether a credential submission is currently allowed. See docs/adr/remote-entry.md. */
export function checkRateLimit(): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now();
  if (now - lastFailureAt > DECAY_WINDOW_MS) failureCount = 0;
  if (now < blockedUntil)
    return { allowed: false, retryAfterMs: blockedUntil - now };
  return { allowed: true, retryAfterMs: 0 };
}

/** Record a failed submission. See docs/adr/remote-entry.md. */
export function recordFailure(): void {
  const now = Date.now();
  failureCount += 1;
  lastFailureAt = now;
  if (failureCount > BURST_ALLOWANCE) {
    const delay = Math.min(
      BASE_DELAY_MS * 2 ** (failureCount - BURST_ALLOWANCE),
      MAX_DELAY_MS,
    );
    blockedUntil = now + delay;
  }
}

export function recordSuccess(): void {
  failureCount = 0;
  blockedUntil = 0;
}
