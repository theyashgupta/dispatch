import { useRef, useState } from "react";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import type { SessionAttachmentUpload } from "../../shared/session-attachments.js";
import { sendFailureCopy } from "../../shared/composer-state.js";
import { showsQueue } from "../../shared/chat-queue.js";
import type { ApiFailure } from "@/lib/http";
import type { StreamActionResult } from "./stream-api.js";
import { changeQueue, listQueue } from "./chat-queue-api.js";

const changed = "The queue changed. Look at it and try again.";
const conflicts: Record<string, string> = {
  "row-gone": "This message is no longer in the queue.",
  "row-sent": "Claude already has this message.",
  "row-changed": changed,
  "hold-changed": changed,
  "queue-full": "The queue is full. Remove a message first.",
  "session-state-refused": "Answer the request above",
};

function queueOptions(owner: string) {
  return queryOptions({
    queryKey: ["chat-queue", owner],
    networkMode: "always",
    queryFn: ({ signal }) => listQueue(owner, signal),
    staleTime: 0,
    retry: false,
  });
}

type Result = StreamActionResult | ApiFailure;

export function queueMutation(client: QueryClient, owner: string) {
  const options = queueOptions(owner);
  const refresh = async (result: Result | undefined, fallback?: string) => {
    if (result && !result.ok && result.status === 409) {
      const message =
        "body" in result
          ? (result.body as { message?: string } | null)?.message
          : result.message;
      toast.error(
        conflicts[result.error ?? ""] ??
          message ??
          fallback ??
          sendFailureCopy({ ...result, reason: null }),
      );
    }
    await client.cancelQueries({ queryKey: options.queryKey });
    try {
      await client.fetchQuery(options);
    } catch {
      toast.error("Dispatch could not read the queue.");
    }
  };
  return {
    refresh,
    mutationFn: changeQueue,
    onSettled: async (result: Result | undefined) => {
      if (!result || (!result.ok && result.status !== 409))
        toast.error("Dispatch could not change the queue.");
      await refresh(result);
    },
  };
}

export function useChatQueue(owner: string, sessionId: string) {
  const enabled = showsQueue(sessionId);
  const client = useQueryClient();
  const options = queueMutation(client, owner);
  const { mutate } = useMutation(options);
  const { data } = useQuery({
    ...queueOptions(owner),
    enabled,
    refetchInterval: 2000,
  });
  const [hidden, hide] = useState<string>();
  const retry = useRef<{ key: string; id: string } | null>(null);
  if (!enabled) return undefined;
  return {
    rows: data,
    hidden,
    mutate,
    refresh: options.refresh,
    begin(text: string, files: SessionAttachmentUpload[]) {
      const key = JSON.stringify([sessionId, text, files]);
      if (retry.current?.key !== key)
        retry.current = { key, id: crypto.randomUUID() };
      hide(retry.current.id);
      return retry.current.id;
    },
    remember(id: string, text: string, uploads: SessionAttachmentUpload[]) {
      const files = uploads.map(({ name }) => ({ name, kind: "file" }));
      client.setQueryData(queueOptions(owner).queryKey, (rows = []) =>
        rows.some((row) => row.id === id)
          ? rows
          : [
              ...rows,
              {
                ownerId: owner,
                sessionId,
                id,
                text,
                files,
                state: "waiting" as const,
                rev: 1,
                position: rows.length,
                reason: null,
                holdId: null,
              },
            ],
      );
    },
    stored: () => {
      retry.current = null;
      hide(undefined);
    },
  };
}
