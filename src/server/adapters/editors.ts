import { run } from "../shared/exec/index.js";
import { resolveBinaryPath } from "../shared/binary/index.js";

let paths: { code: string | null; cursor: string | null } = {
  code: null,
  cursor: null,
};

/**
 * Keep editor paths private when the server starts (T-06-03).
 *
 * @remarks Return only availability flags for the board. A lookup failure gives null
 * and does not reject the promise.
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
 * Pass the workspace path as one argument without interpolation or a shell (T-06-01).
 *
 * @remarks Both editors pass control to the GUI and exit quickly, so do not detach them.
 * An upgrade, move or removal can invalidate the cached path, so refresh it and retry once.
 * A missing editor must give later requests a 400 error and the caller must log launch failures (T-06-04).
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
