import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import {
  basename,
  delimiter,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";

interface Dependencies {
  exists: (file: string) => boolean;
  realpath: (file: string) => string;
  tmpdir: string;
  repo: string;
  cwd: string;
}

function guarded(name: string) {
  return name === "tmux" || name === "claude" || name === "codex";
}

function absolute(cwd: string, path: string) {
  return isAbsolute(path) ? path : `${cwd}${sep}${path}`;
}

function under(root: string, file: string) {
  const path = relative(root, file);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export function refusal(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  deps: Dependencies,
): string | null {
  const name = basename(file);
  if (!guarded(name)) return null;
  if (name === "tmux" && args.length === 1 && args[0] === "-V") return null;

  const candidates = file.includes(sep)
    ? [file]
    : (env.PATH ?? "/usr/bin:/bin")
        .split(delimiter)
        .map((dir) => (dir ? `${dir}${sep}${file}` : file));
  const found = candidates
    .map((path) => absolute(deps.cwd, path))
    .find(deps.exists);
  if (!found) return null;
  const target = deps.realpath(found);
  if (under(deps.realpath(deps.tmpdir), target)) return null;
  const repo = deps.realpath(deps.repo);
  if (
    under(repo, target) &&
    !relative(repo, target).split(sep).includes("node_modules")
  )
    return null;
  return `Refused in a card session: this test starts the real ${name}. CI of the pull request runs it. Rule: docs/standards/card-checks.md, Test safety.`;
}

interface Options {
  cwd?: string | URL;
  env?: NodeJS.ProcessEnv;
}

interface SpawnRequest {
  file: string;
  args: string[];
  envPairs?: string[];
  cwd?: string | Buffer;
}

type SyncArgs = [string, (string[] | Options)?, Options?];

interface SyncCall {
  (file: string, options?: Options): unknown;
  (file: string, args: string[], options?: Options): unknown;
}

interface ChildProcesses {
  ChildProcess: { prototype: object };
  spawnSync: SyncCall;
  execFileSync: SyncCall;
}

/**
 * Guard the normalized async request and both synchronous entry points.
 *
 * @remarks Node prepends argv0 and flattens the environment before prototype.spawn. Hooking there preserves execFile's custom promisifier.
 */
export function install(childProcess: ChildProcesses, deps: Dependencies) {
  function guard(file: string, args: string[], options?: Options) {
    if (!guarded(basename(file))) return;
    const dir = options?.cwd;
    const cwd = dir instanceof URL ? fileURLToPath(dir) : dir;
    const reason = refusal(file, args, options?.env ?? process.env, {
      ...deps,
      cwd: cwd ? absolute(deps.cwd, cwd) : deps.cwd,
    });
    if (reason) {
      process.stderr.write(`${reason}\n`);
      throw new Error(reason);
    }
  }

  const prototype = childProcess.ChildProcess.prototype as {
    spawn: (request: SpawnRequest) => number;
  };
  const spawn = prototype.spawn;
  prototype.spawn = function (request) {
    const path = request.envPairs?.find((pair) => pair.startsWith("PATH="));
    guard(request.file, request.args.slice(1), {
      cwd: request.cwd?.toString(),
      env: request.envPairs ? { PATH: path?.slice(5) } : process.env,
    });
    return spawn.call(this, request);
  };

  for (const key of ["spawnSync", "execFileSync"] as const) {
    childProcess[key] = new Proxy(childProcess[key], {
      apply(target, receiver, args: SyncArgs) {
        const [file, second, third] = args;
        if (Array.isArray(second)) guard(file, second, third);
        else guard(file, [], second ?? third);
        const result: unknown = Reflect.apply(target, receiver, args);
        return result;
      },
    });
  }
  syncBuiltinESMExports();
}

if (process.env.DISPATCH_CARD_ID) {
  install(process.getBuiltinModule("child_process"), {
    exists(file) {
      try {
        accessSync(file, constants.X_OK);
        return statSync(file).isFile();
      } catch {
        return false;
      }
    },
    realpath: realpathSync.native,
    tmpdir: tmpdir(),
    repo: resolve(import.meta.dirname, "../../.."),
    get cwd() {
      return process.cwd();
    },
  });
}
