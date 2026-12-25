import type {
  AttachmentUploader,
  ReadyUpload,
} from "../../../shared/session-attachments.js";

export type UploadState =
  | { status: "uploading" }
  | { status: "failed"; reason: string }
  | { status: "ready"; result: ReadyUpload };

type UploadListener = (id: string, state: UploadState) => void;

interface Job {
  id: string;
  file: File;
  controller: AbortController;
  finish: () => void;
  discard?: (id: string) => void;
}

/**
 * Keep each file available for retry while limiting concurrent transfers.
 * @remarks Adapted from T3 Code attachmentUploadQueue.ts. A removed job cannot publish a late result.
 */
export function uploadQueue(upload: AttachmentUploader) {
  let update: UploadListener | undefined;
  const jobs = new Map<string, Job>();
  const waiting: Job[] = [];
  let active = 0;

  async function run(job: Job) {
    const { id, file, controller } = job;
    active++;
    let state: UploadState;
    try {
      const result = await upload(file, controller.signal);
      state = { status: "ready", result };
    } catch (error) {
      state = {
        status: "failed",
        reason:
          error instanceof Error ? error.message : "Upload failed. Try again.",
      };
    }
    active--;
    if (jobs.get(id) === job) {
      jobs.delete(id);
      update?.(id, state);
    } else if (state.status === "ready") job.discard?.(state.result.uploadId);
    job.finish();
    pump();
  }

  function pump() {
    while (active < 3 && waiting.length) {
      const job = waiting.shift();
      if (job && jobs.get(job.id) === job) void run(job);
    }
  }

  function remove(id: string, discard?: (id: string) => void) {
    const job = jobs.get(id);
    jobs.delete(id);
    if (job) job.discard = discard;
    job?.controller.abort();
    job?.finish();
  }

  return {
    listen(listener: UploadListener) {
      update = listener;
    },
    start({ id, file }: { id: string; file: File }) {
      if (jobs.has(id)) return Promise.resolve();
      return new Promise<void>((finish) => {
        const job = { id, file, finish, controller: new AbortController() };
        jobs.set(id, job);
        waiting.push(job);
        update?.(id, { status: "uploading" });
        pump();
      });
    },
    remove,
    clear() {
      update = undefined;
      waiting.length = 0;
      for (const id of jobs.keys()) remove(id);
    },
  };
}
