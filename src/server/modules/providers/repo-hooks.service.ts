import fs from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import { REPO_HOOK_PATH } from "../../shared/config/index.js";
import { repoHooks, repoRule, ownedRule } from "./utils/index.js";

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
  const rules = new Map<string, string>();
  const wrapper = repos.length > 1 ? REPO_HOOK_PATH : undefined;
  for (const name of repos) {
    const dir = path.join(workspace, name);
    if (path.dirname(dir) !== workspace || name === ".claude") continue;
    try {
      if (!(await stat(dir))?.isDirectory()) continue;
      const repo = await fs.realpath(dir);
      const config = await source(repo, path.join(repo, ".claude"));
      if (!config) continue;
      try {
        const settings = await source(repo, path.join(config, "settings.json"));
        if (settings && (await fs.stat(settings)).isFile()) {
          const map = repoHooks(
            await fs.readFile(settings, "utf8"),
            dir,
            wrapper,
          );
          for (const [event, groups] of Object.entries(map))
            hooks.set(event, [...(hooks.get(event) ?? []), ...groups]);
        }
      } catch {
        console.warn("Cannot read repository settings for", name);
      }
      const folder = await source(repo, path.join(config, "rules"));
      if (!folder) continue;
      for (const entry of await fs.readdir(folder)) {
        if (!entry.endsWith(".md")) continue;
        const file = await source(repo, path.join(folder, entry));
        if (file && (await fs.stat(file)).isFile())
          rules.set(
            name + "__" + entry,
            repoRule(await fs.readFile(file, "utf8"), name),
          );
      }
    } catch {
      console.warn("Cannot read repository files for", name);
    }
  }
  return { hooks, rules };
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

function owned(text: string, rule: boolean) {
  if (rule) return ownedRule(text);
  try {
    const settings: unknown = JSON.parse(text);
    return (
      typeof settings === "object" &&
      settings !== null &&
      "_dispatchOwned" in settings &&
      settings._dispatchOwned === true
    );
  } catch {
    return false;
  }
}

async function update(file: string, next: string | undefined, rule: boolean) {
  try {
    const existing = await stat(file);
    if (existing) {
      const current = existing.isFile()
        ? await fs.readFile(file, "utf8")
        : undefined;
      if (current === undefined || !owned(current, rule)) {
        if (next !== undefined) console.warn("Skip the user file", file);
        return;
      }
      if (current === next) return;
      if (next === undefined) await fs.unlink(file);
    }
    if (next !== undefined) await writeFileAtomic(file, next);
  } catch {
    console.warn("Cannot update", file);
  }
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
    const { hooks, rules } = await collect(workspace, repos);
    const dir = path.join(workspace, ".claude");
    if (!(await folderReady(dir, hooks.size + rules.size > 0))) return;
    await update(
      path.join(dir, "settings.json"),
      hooks.size
        ? JSON.stringify(
            { _dispatchOwned: true, hooks: Object.fromEntries(hooks) },
            null,
            2,
          ) + "\n"
        : undefined,
      false,
    );
    const folder = path.join(dir, "rules");
    if (!(await folderReady(folder, rules.size > 0))) return;
    for (const name of new Set([
      ...(await fs.readdir(folder)),
      ...rules.keys(),
    ])) {
      if (name.endsWith(".md"))
        await update(path.join(folder, name), rules.get(name), true);
    }
  } catch {
    console.warn("Cannot update the workspace hooks and rules.");
  }
}
