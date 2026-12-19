import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import { REPO_HOOK_PATH } from "../../shared/config/index.js";
import { run } from "../../shared/exec/index.js";
import {
  REPO_HOOK_GIT,
  onlyRepoHooks,
  repoHooks,
  wrapRepoHooks,
} from "./utils/index.js";

async function stat(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function source(repo: string, file: string) {
  if (!(await stat(file))) return;
  const real = await fs.realpath(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT" && error.code !== "ELOOP") throw error;
    return undefined;
  });
  if (real?.startsWith(repo + path.sep)) return real;
}

type Repository = { path: string; base: string };
const END_OF_OPTIONS = "-".repeat(2);

function git(dir: string, command: string, ...args: string[]) {
  const options = REPO_HOOK_GIT;
  return run(
    "git",
    [
      ...options.args,
      command,
      ...(command === "diff" ? options.diff : []),
      ...args,
    ],
    { cwd: dir, env: options.env },
  );
}

/** Match branch names in memory so Git never receives a name from the workspace as an argument. */
async function baseCommit(dir: string, base: string, inherited?: string) {
  const { stdout } = await git(
    dir,
    "for-each-ref",
    "--format=%(refname)%09%(objectname)",
    "refs/heads/",
    "refs/remotes/origin/",
  );
  const refs = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab !== -1) refs.set(line.slice(0, tab), line.slice(tab + 1));
  }
  return (
    (inherited ? refs.get("refs/heads/" + inherited) : undefined) ??
    refs.get("refs/remotes/origin/" + base) ??
    refs.get("refs/heads/" + base)
  );
}

/** Use the same branch order as worktree creation without fetching during launch. */
async function checkBase(dir: string, base: string, inherited?: string) {
  if (!base || base.startsWith("-") || inherited?.startsWith("-"))
    return "Base missing";
  const top = await git(dir, "rev-parse", "--show-cdup");
  if (top.stdout.trim() !== "") return "Git failed";
  const commit = await baseCommit(dir, base, inherited);
  if (commit === undefined) return "Base missing";
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return "Git failed";
  try {
    await git(dir, "diff", "--quiet", commit, END_OF_OPTIONS, ".claude");
  } catch (error) {
    if ((error as { code?: number }).code === 1)
      return "The .claude folders are not equal";
    throw error;
  }
  const { stdout } = await git(
    dir,
    "ls-files",
    "--others",
    END_OF_OPTIONS,
    ".claude",
  );
  if (stdout) return "The .claude folders are not equal";
}

async function collect(
  workspace: string,
  repos: Repository[],
  inherited?: string,
) {
  const contributors = new Map<string, ReturnType<typeof repoHooks>>();
  for (const { path: location, base } of repos) {
    const name = path.basename(location);
    const dir = path.join(workspace, name);
    if (
      path.dirname(dir) !== workspace ||
      name === ".claude" ||
      contributors.has(dir)
    )
      continue;
    try {
      if (!(await stat(dir))?.isDirectory()) continue;
      const reason = await checkBase(dir, base, inherited).catch(
        () => "Git failed",
      );
      if (reason) {
        console.warn(reason + " in", name);
        continue;
      }
      const repo = await fs.realpath(dir);
      const config = await source(repo, path.join(repo, ".claude"));
      if (!config) continue;
      const settings = await source(repo, path.join(config, "settings.json"));
      if (!settings || !(await fs.stat(settings)).isFile()) continue;
      const map = repoHooks(await fs.readFile(settings, "utf8"));
      if (
        Object.values(map).some((groups) =>
          groups.some((group) => group.hooks.length > 0),
        )
      )
        contributors.set(dir, map);
    } catch {
      console.warn("Cannot read repository settings for", name);
    }
  }
  const hooks = new Map<string, ReturnType<typeof repoHooks>[string]>();
  for (const [dir, map] of contributors) {
    wrapRepoHooks(map, dir, REPO_HOOK_PATH, contributors.size > 1);
    for (const [event, groups] of Object.entries(map))
      hooks.set(event, [...(hooks.get(event) ?? []), ...groups]);
  }
  return hooks;
}

async function folderReady(dir: string, needed: boolean) {
  const existing = await stat(dir);
  if (existing?.isDirectory()) return true;
  if (existing) {
    console.warn("Cannot use the folder", dir);
    return false;
  }
  if (needed) await fs.mkdir(dir);
  return needed;
}

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function hashesOf(mark: string): Promise<string[] | null> {
  const text = await fs.readFile(mark, "utf8");
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    typeof record === "object" &&
    record !== null &&
    "file" in record &&
    record.file === "settings.json" &&
    "sha256" in record &&
    Array.isArray(record.sha256) &&
    record.sha256.length > 0 &&
    record.sha256.every((value) => typeof value === "string")
  )
    return record.sha256;
  return null;
}

/** Either version can be on disk if the process stops between atomic writes. */
async function update(dir: string, next: Buffer | undefined) {
  const settings = path.join(dir, "settings.json");
  const mark = path.join(dir, ".dispatch-owned");
  const existing = await stat(settings);
  const marker = await stat(mark);
  if ((existing && !existing.isFile()) || (marker && !marker.isFile())) {
    console.warn("Cannot use the workspace settings or ownership file in", dir);
    return;
  }
  const writeMark = (sha256: string[]) =>
    writeFileAtomic(
      mark,
      JSON.stringify({ file: "settings.json", sha256 }) + "\n",
    );
  let old: string | undefined;
  if (existing) {
    const current = await fs.readFile(settings);
    old = sha256(current);
    const hashes = marker ? await hashesOf(mark) : [];
    const owned =
      hashes === null
        ? onlyRepoHooks(current.toString("utf8"), REPO_HOOK_PATH)
        : hashes.includes(old);
    if (!owned) {
      console.warn("Keep the user settings in", dir);
      return;
    }
    if (!next) {
      await fs.unlink(settings);
      await fs.unlink(mark);
      return;
    }
    if (old === sha256(next)) {
      if (hashes?.length !== 1) await writeMark([old]);
      return;
    }
  }
  if (!next) return;
  const hash = sha256(next);
  await writeMark(old ? [old, hash] : [hash]);
  await writeFileAtomic(settings, next);
  await writeMark([hash]);
}

/** Review worktrees can contain commands from an untrusted branch. */
export async function syncRepoHooks(
  cwd: string,
  repos: Repository[],
  enabled: boolean,
  review: boolean,
  inherited?: string,
) {
  try {
    const workspace = path.resolve(cwd);
    const hooks = await collect(
      workspace,
      enabled && !review ? repos : [],
      inherited,
    );
    const dir = path.join(workspace, ".claude");
    if (!(await folderReady(dir, hooks.size > 0))) return;
    await update(
      dir,
      hooks.size
        ? Buffer.from(
            JSON.stringify({ hooks: Object.fromEntries(hooks) }, null, 2) +
              "\n",
          )
        : undefined,
    );
  } catch {
    console.warn("Cannot update the workspace hooks.");
  }
}
