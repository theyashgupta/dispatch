import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  safeAttachmentName,
  SESSION_UPLOADS_DIR,
  type SniffedType,
} from "../../../shared/session-attachments.js";

export interface UploadFile {
  name: string;
  bytes: Buffer;
  type?: SniffedType;
}

export class UploadsRefusedError extends Error {}

/**
 * The uploads folder of a worktree, created 0o700 with a `.gitignore` of `*` when missing.
 *
 * @remarks The folder ignores itself so the repo `.gitignore` is never edited. Its real path must stay inside the worktree, so a symlinked folder is refused.
 */
async function uploadsFolder(worktree: string): Promise<string> {
  const root = await fsp.realpath(worktree);
  const dir = path.join(root, SESSION_UPLOADS_DIR);
  await fsp.mkdir(dir, { mode: 0o700, recursive: true });
  const real = await fsp.realpath(dir);
  if (real !== dir) {
    throw new UploadsRefusedError("the uploads folder leaves the worktree");
  }
  await fsp
    .writeFile(path.join(dir, ".gitignore"), "*\n", { flag: "wx", mode: 0o600 })
    .catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "EEXIST") throw err;
    });
  return dir;
}

function uploadPath(dir: string, file: UploadFile) {
  const hash = createHash("sha256")
    .update(file.bytes)
    .digest("hex")
    .slice(0, 12);
  return path.resolve(
    dir,
    `${hash}-${safeAttachmentName(file.name, file.type)}`,
  );
}

/** Queue admission needs the eventual path length before the upload folder exists. */
export async function plannedUploadPaths(
  worktree: string,
  files: UploadFile[],
) {
  const dir = path.join(await fsp.realpath(worktree), SESSION_UPLOADS_DIR);
  return files.map((file) => uploadPath(dir, file));
}

/**
 * Write uploaded files into `<worktree>/.dispatch-uploads/`.
 *
 * @remarks A file is named `<sha256 first 12 hex>-<safe name>`, so the same bytes under the same name land on one path, and an existing plain file there is the same upload. The write never follows a link at the target, and no file is read.
 */
export async function saveUploads(
  worktree: string,
  files: UploadFile[],
): Promise<string[]> {
  if (worktree === "" || !path.isAbsolute(worktree)) {
    throw new UploadsRefusedError("the session has no worktree");
  }
  const dir = await uploadsFolder(worktree);
  const out: string[] = [];
  for (const file of files) {
    const target = uploadPath(dir, file);
    if (path.dirname(target) !== dir) {
      throw new UploadsRefusedError("an upload path leaves the uploads folder");
    }
    await fsp
      .writeFile(target, file.bytes, { flag: "wx", mode: 0o600 })
      .catch(async (err: NodeJS.ErrnoException) => {
        if (err.code !== "EEXIST") throw err;
        if (!(await fsp.lstat(target)).isFile()) {
          throw new UploadsRefusedError("an upload path is not a plain file");
        }
      });
    out.push(target);
  }
  return out;
}
