import fsp from "node:fs/promises";
import path from "node:path";
import { ValidationError } from "../../shared/errors/index.js";

const ROOT_FOLDER_REFUSAL =
  "A chat cannot run in the root folder of the disk. Pick a project folder.";

/** The real path of a folder that the person picked. See docs/adr/chat-folders.md. */
export async function pickedFolder(folder: string): Promise<string> {
  const invalid = new ValidationError("invalid-folder", {
    reason: "The folder does not exist or is not a folder.",
  });
  if (!path.isAbsolute(folder)) throw invalid;
  const real = await fsp.realpath(folder).catch(() => null);
  if (real === null || !(await fsp.stat(real)).isDirectory()) throw invalid;
  if (real === path.parse(real).root) {
    throw new ValidationError("invalid-folder", {
      reason: ROOT_FOLDER_REFUSAL,
      message: ROOT_FOLDER_REFUSAL,
    });
  }
  return real;
}
