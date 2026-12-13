import fsp from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import {
  isPostId,
  isRunId,
  isSessionId,
  type PrReviewSession,
  type ReviewPost,
  type ReviewRun,
} from "../../shared/pr-review.js";
import { DISPATCH_DATA_DIR } from "./data-dir.js";

const ROOT = path.resolve(DISPATCH_DATA_DIR, "reviews");

const FIXED_NAMES = new Set([
  "runs",
  "posts",
  "session.json",
  "run.json",
  "findings.json",
  "context.json",
  "re-review.json",
  "gh-config",
  "claude-config",
]);

/** True for a post file name `<postId>.json`. */
function isPostFile(name: string): boolean {
  return name.endsWith(".json") && isPostId(name.slice(0, -".json".length));
}

/** True for one path part the reviews folder can hold. */
function isReviewPart(part: string): boolean {
  return (
    FIXED_NAMES.has(part) ||
    isSessionId(part) ||
    isRunId(part) ||
    isPostFile(part)
  );
}

/**
 * Resolve a path inside the reviews folder from checked parts, or throw.
 *
 * @remarks Each part must be a session id, a run id, a post file or a fixed name, so a request
 * value never reaches the file system unchecked.
 */
export function insideReviews(...parts: string[]): string {
  if (parts.length === 0 || !parts.every(isReviewPart)) {
    throw new Error("Invalid review path");
  }
  const p = path.resolve(ROOT, ...parts);
  if (!p.startsWith(ROOT + path.sep)) throw new Error("Invalid review path");
  return p;
}

/** The folder of one run; the session writes `findings.json` here and Dispatch writes `context.json`. */
export function reviewRunDir(sessionId: string, runId: string): string {
  return insideReviews(sessionId, "runs", runId);
}

export type RunFileName = "findings.json" | "context.json" | "re-review.json";

/** One file of a run folder, such as `findings.json` or `context.json`. */
export function reviewFile(
  sessionId: string,
  runId: string,
  name: RunFileName | "run.json",
): string {
  return insideReviews(sessionId, "runs", runId, name);
}

/** Write a JSON file inside the reviews folder; a path outside it throws. */
async function writeJson(file: string, value: unknown): Promise<void> {
  const p = path.resolve(file);
  if (!p.startsWith(ROOT + path.sep)) throw new Error("Invalid review path");
  await fsp.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
  await writeFileAtomic(p, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  });
}

/** Read a JSON file inside the reviews folder, or null; a path outside it throws. */
async function readJson<T>(file: string): Promise<T | null> {
  const p = path.resolve(file);
  if (!p.startsWith(ROOT + path.sep)) throw new Error("Invalid review path");
  try {
    return JSON.parse(await fsp.readFile(p, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Read the JSON file `file(name)` answers for each entry of `dir`; a null path skips the entry. */
async function readAll<T>(
  dir: string,
  file: (name: string) => string | null,
): Promise<T[]> {
  const p = path.resolve(dir);
  if (!p.startsWith(ROOT + path.sep)) throw new Error("Invalid review path");
  const names = await fsp.readdir(p).catch(() => [] as string[]);
  const files = names.map(file).filter((name): name is string => name !== null);
  const found = await Promise.all(files.map((f) => readJson<T>(f)));
  return found.filter((value) => value !== null);
}

/** Read one review session with its runs and posts, oldest first, or null; an invalid id reads as null. */
export async function readReviewSession(
  sessionId: string,
): Promise<PrReviewSession | null> {
  if (!isSessionId(sessionId)) return null;
  const session = await readJson<PrReviewSession>(
    insideReviews(sessionId, "session.json"),
  );
  if (!session) return null;
  const runs = await readAll<ReviewRun>(
    insideReviews(sessionId, "runs"),
    (name) =>
      isRunId(name) ? insideReviews(sessionId, "runs", name, "run.json") : null,
  );
  const posts = await readAll<ReviewPost>(
    insideReviews(sessionId, "posts"),
    (name) =>
      isPostFile(name) ? insideReviews(sessionId, "posts", name) : null,
  );
  return {
    ...session,
    runs: runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    posts: posts.sort((a, b) => a.postedAt.localeCompare(b.postedAt)),
  };
}

/** Read every review session; a folder whose name is not a session id is skipped. */
export async function readReviewSessions(): Promise<PrReviewSession[]> {
  const ids = await fsp.readdir(ROOT).catch(() => [] as string[]);
  const sessions = await Promise.all(
    ids.filter(isSessionId).map(readReviewSession),
  );
  return sessions.filter((s): s is PrReviewSession => s !== null);
}

/** Save the session record; its runs and posts live in their own files. */
export async function writeReviewSession(
  session: PrReviewSession,
): Promise<void> {
  await writeJson(insideReviews(session.id, "session.json"), {
    ...session,
    runs: [],
    posts: [],
  });
}

/**
 * Create the folder and record of a new run.
 *
 * @remarks The run folder is made without `recursive`, so a run id that already exists throws
 * instead of overwriting an older run.
 */
export async function createReviewRun(
  sessionId: string,
  run: ReviewRun,
): Promise<void> {
  await fsp.mkdir(insideReviews(sessionId, "runs"), {
    recursive: true,
    mode: 0o700,
  });
  await fsp.mkdir(reviewRunDir(sessionId, run.id), { mode: 0o700 });
  await writeJson(reviewFile(sessionId, run.id, "run.json"), run);
}

/** Save an existing run. */
export async function writeReviewRun(
  sessionId: string,
  run: ReviewRun,
): Promise<void> {
  await writeJson(reviewFile(sessionId, run.id, "run.json"), run);
}

/** Save one post record. */
export async function writeReviewPost(
  sessionId: string,
  post: ReviewPost,
): Promise<void> {
  await writeJson(insideReviews(sessionId, "posts", `${post.id}.json`), post);
}

/** Save a file of the run folder, such as `context.json`. */
export async function writeRunFile(
  sessionId: string,
  runId: string,
  name: RunFileName,
  value: unknown,
): Promise<void> {
  await writeJson(reviewFile(sessionId, runId, name), value);
}

const CLONES_FILE = path.join(ROOT, "clones.json");

/** The kept clone path of each GitHub repository, keyed by lower case `owner/repo`. */
export async function readCloneChoices(): Promise<Record<string, string>> {
  return (await readJson<Record<string, string>>(CLONES_FILE)) ?? {};
}

/** Keep `clonePath` as the clone of the GitHub repository `repo`. */
export async function writeCloneChoice(
  repo: string,
  clonePath: string,
): Promise<void> {
  const choices = await readCloneChoices();
  await writeJson(CLONES_FILE, {
    ...choices,
    [repo.toLowerCase()]: clonePath,
  });
}
