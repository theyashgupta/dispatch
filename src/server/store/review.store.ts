import fsp from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import type {
  PrReviewSession,
  ReviewPost,
  ReviewRun,
} from "../../shared/pr-review.js";
import { DISPATCH_DATA_DIR } from "./data-dir.js";

const REVIEWS_DIR = path.join(DISPATCH_DATA_DIR, "reviews");

/** The folder of one review session. */
export function reviewDir(sessionId: string): string {
  return path.join(REVIEWS_DIR, sessionId);
}

/** The folder of one run; the session writes `findings.json` here and Dispatch writes `context.json`. */
export function reviewRunDir(sessionId: string, runId: string): string {
  return path.join(reviewDir(sessionId), "runs", runId);
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  });
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function readAll<T>(
  dir: string,
  file: (name: string) => string,
): Promise<T[]> {
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const found = await Promise.all(
    names.map((name) => readJson<T>(path.join(dir, file(name)))),
  );
  return found.filter((value) => value !== null);
}

/** Read one review session with its runs and posts, oldest first, or null. */
export async function readReviewSession(
  sessionId: string,
): Promise<PrReviewSession | null> {
  const dir = reviewDir(sessionId);
  const session = await readJson<PrReviewSession>(
    path.join(dir, "session.json"),
  );
  if (!session) return null;
  const runs = await readAll<ReviewRun>(path.join(dir, "runs"), (name) =>
    path.join(name, "run.json"),
  );
  const posts = await readAll<ReviewPost>(path.join(dir, "posts"), (n) => n);
  return {
    ...session,
    runs: runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    posts: posts.sort((a, b) => a.postedAt.localeCompare(b.postedAt)),
  };
}

/** Read every review session. */
export async function readReviewSessions(): Promise<PrReviewSession[]> {
  const ids = await fsp.readdir(REVIEWS_DIR).catch(() => [] as string[]);
  const sessions = await Promise.all(ids.map(readReviewSession));
  return sessions.filter((s): s is PrReviewSession => s !== null);
}

/** Save the session record; its runs and posts live in their own files. */
export async function writeReviewSession(
  session: PrReviewSession,
): Promise<void> {
  await writeJson(path.join(reviewDir(session.id), "session.json"), {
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
  const dir = reviewRunDir(sessionId, run.id);
  await fsp.mkdir(path.dirname(dir), { recursive: true, mode: 0o700 });
  await fsp.mkdir(dir, { mode: 0o700 });
  await writeJson(path.join(dir, "run.json"), run);
}

/** Save an existing run. */
export async function writeReviewRun(
  sessionId: string,
  run: ReviewRun,
): Promise<void> {
  await writeJson(path.join(reviewRunDir(sessionId, run.id), "run.json"), run);
}

/** Save one post record. */
export async function writeReviewPost(
  sessionId: string,
  post: ReviewPost,
): Promise<void> {
  await writeJson(
    path.join(reviewDir(sessionId), "posts", `${post.id}.json`),
    post,
  );
}

/** Save a file of the run folder, such as `context.json`. */
export async function writeRunFile(
  sessionId: string,
  runId: string,
  name: string,
  value: unknown,
): Promise<void> {
  await writeJson(path.join(reviewRunDir(sessionId, runId), name), value);
}
