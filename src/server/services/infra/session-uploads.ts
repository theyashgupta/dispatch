import { constants } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  safeAttachmentName,
  SESSION_UPLOADS_DIR,
  type SniffedType,
} from "../../../shared/session-attachments.js";

export interface UploadFile {
  name: string;
  bytes: Buffer | (() => Promise<Buffer>);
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

/**
 * Write uploaded files into `<worktree>/.dispatch-uploads/`.
 *
 * @remarks A file is named `<sha256 first 12 hex>-<safe name>`, so the same bytes under the same name land on one path, and a hard link publishes the completed file and a rename repairs a damaged plain file.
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
    const bytes =
      typeof file.bytes === "function" ? await file.bytes() : file.bytes;
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const target = path.resolve(
      dir,
      `${hash}-${safeAttachmentName(file.name, file.type)}`,
    );
    if (path.dirname(target) !== dir) {
      throw new UploadsRefusedError("an upload path leaves the uploads folder");
    }
    const temporary = path.join(dir, ".partial-" + randomUUID());
    let repaired = false;
    const handle = await fsp.open(temporary, "wx", 0o600);
    try {
      try {
        await handle.writeFile(bytes);
      } finally {
        await handle.close();
      }
      try {
        await fsp.link(temporary, target);
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          )
        )
          throw error;
        if (!(await fsp.lstat(target)).isFile())
          throw new UploadsRefusedError("an upload path is not a plain file");
        const existing = await fsp.open(
          target,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const info = await existing.stat();
          if (!info.isFile())
            throw new UploadsRefusedError("an upload path is not a plain file");
          if (
            info.size !== bytes.length ||
            !(await existing.readFile()).equals(bytes)
          ) {
            await fsp.rename(temporary, target);
            repaired = true;
          }
        } finally {
          await existing.close();
        }
      }
    } finally {
      if (!repaired) await fsp.unlink(temporary);
    }
    out.push(target);
  }
  return out;
}
