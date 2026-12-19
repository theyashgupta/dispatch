import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import { REPO_HOOK_PATH } from "../../shared/config/index.js";
import { repoHooks } from "./utils/index.js";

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

async function collect(workspace: string, repos: string[]) {
  const hooks = new Map<string, ReturnType<typeof repoHooks>[string]>();
  const wrapper = repos.length > 1 ? REPO_HOOK_PATH : undefined;
  for (const name of repos) {
    const dir = path.join(workspace, name);
    if (path.dirname(dir) !== workspace || name === ".claude") continue;
    try {
      if (!(await stat(dir))?.isDirectory()) continue;
      const repo = await fs.realpath(dir);
      const config = await source(repo, path.join(repo, ".claude"));
      if (!config) continue;
      const settings = await source(repo, path.join(config, "settings.json"));
      if (!settings || !(await fs.stat(settings)).isFile()) continue;
      const map = repoHooks(await fs.readFile(settings, "utf8"), dir, wrapper);
      for (const [event, groups] of Object.entries(map))
        hooks.set(event, [...(hooks.get(event) ?? []), ...groups]);
    } catch {
      console.warn("Cannot read repository settings for", name);
    }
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

async function matches(mark: string, current: Buffer) {
  const record: unknown = JSON.parse(await fs.readFile(mark, "utf8"));
  return (
    typeof record === "object" &&
    record !== null &&
    "file" in record &&
    record.file === "settings.json" &&
    "sha256" in record &&
    record.sha256 === sha256(current)
  );
}

/** Write the mark last so an interrupted update cannot authorize a later overwrite. */
async function update(dir: string, next: Buffer | undefined) {
  const settings = path.join(dir, "settings.json");
  const mark = path.join(dir, ".dispatch-owned");
  const existing = await stat(settings);
  const marker = await stat(mark);
  if ((existing && !existing.isFile()) || (marker && !marker.isFile())) {
    console.warn("Cannot use the workspace settings or ownership file in", dir);
    return;
  }
  if (existing) {
    const current = await fs.readFile(settings);
    if (!marker || !(await matches(mark, current))) {
      console.warn("Keep the user settings in", dir);
      return;
    }
    if (!next) {
      await fs.unlink(settings);
      await fs.unlink(mark);
      return;
    }
    if (current.equals(next)) return;
  }
  if (!next) return;
  await writeFileAtomic(settings, next);
  await writeFileAtomic(
    mark,
    JSON.stringify({ file: "settings.json", sha256: sha256(next) }) + "\n",
  );
}

/** Review worktrees can contain commands from an untrusted branch. */
export async function syncRepoHooks(
  cwd: string,
  paths: string[],
  enabled: boolean,
  review: boolean,
) {
  try {
    const workspace = path.resolve(cwd);
    const repos =
      enabled && !review
        ? [...new Set(paths.map((p) => path.basename(p)))]
        : [];
    const hooks = await collect(workspace, repos);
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
