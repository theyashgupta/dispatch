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
import { showsQueue } from "../../shared/chat-queue.js";
import { changeQueue, listQueue } from "./chat-queue-api.js";

function conflict(code: string | null) {
  switch (code) {
    case "row-gone":
      return "This message is no longer in the queue.";
    case "row-sent":
      return "Claude already has this message.";
    case "queue-full":
      return "The queue is full. Remove a message first.";
    case "open-request":
    case "session-state-refused":
      return "Answer the request above";
    case "row-changed":
    case "hold-changed":
    default:
      return "The queue changed. Look at it and try again.";
  }
}

function queueOptions(owner: string) {
  return queryOptions({
    queryKey: ["chat-queue", owner],
    queryFn: ({ signal }) => listQueue(owner, signal),
    staleTime: 0,
    retry: false,
  });
}

type Result =
  | { ok: true }
  | { ok: false; status: number; error: string | null };

export function queueMutation(client: QueryClient, owner: string) {
  const options = queueOptions(owner);
  const refresh = async (result: Result | undefined) => {
    if (result && !result.ok && result.status === 409)
      toast.error(conflict(result.error));
    await client.cancelQueries({ queryKey: options.queryKey });
    try {
      await client.fetchQuery(options);
      return true;
    } catch {
      toast.error("Dispatch could not read the queue.");
      return false;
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
    stored: () => {
      retry.current = null;
      hide(undefined);
    },
  };
}
