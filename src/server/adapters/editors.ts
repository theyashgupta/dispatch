import { run } from "../shared/exec/index.js";
import { resolveBinaryPath } from "../shared/binary/index.js";

let paths: { code: string | null; cursor: string | null } = {
  code: null,
  cursor: null,
};

/**
 * Resolve the absolute paths of `code` and `cursor` once at boot, store them module-private.
 *
 * @remarks Return ONLY the availability booleans for the board snapshot. Never rejects
 * (resolveBinaryPath swallows errors and yields null).
 */
export async function resolveEditors(): Promise<{
  code: boolean;
  cursor: boolean;
}> {
  const [code, cursor] = await Promise.all([
    resolveBinaryPath("code"),
    resolveBinaryPath("cursor"),
  ]);
  paths = { code, cursor };
  return { code: code != null, cursor: cursor != null };
}

/**
 * The absolute path for `editor`, or null if unavailable.
 *
 * @remarks Used by the route to validate before launch. Absolute paths stay inside this module.
 * Callers use it only for a null-check.
 */
export function editorPath(editor: "code" | "cursor"): string | null {
  return paths[editor];
}

/**
 * Open `workspacePath` in `editor`. The boot-resolved path can go stale after boot.
 *
 * @remarks `workspacePath` is a SINGLE argv element, never interpolated, never a shell string.
 * `code`/`cursor` hand off to the GUI and exit fast, so do NOT hand-spawn a detached process. On
 * a failed spawn we re-resolve the binary ONCE, refresh the module cache (so editorPath() and
 * future requests see reality) and retry a single time with the fresh path.
 */
export async function launchEditor(
  editor: "code" | "cursor",
  workspacePath: string,
): Promise<void> {
  const bin = paths[editor];
  if (bin == null) {
    throw new Error(`editor "${editor}" is not available on this machine`);
  }
  try {
    await run(bin, [workspacePath]);
  } catch (err) {
    console.error(
      `[editors] "${editor}" launch failed with boot-resolved path; re-resolving and retrying once:`,
      err,
    );
    const fresh = await resolveBinaryPath(editor);
    paths[editor] = fresh;
    if (fresh == null) throw err;
    await run(fresh, [workspacePath]);
  }
}
