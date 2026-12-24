import { useRef, useState } from "react";
import {
  queryOptions,
  useMutation,
  useQueries,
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
import { changeQueue, listQueue, queueState } from "./chat-queue-api.js";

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

export function useUnsentCount(owner?: string) {
  const { data } = useQuery({
    ...queueOptions(owner ?? ""),
    enabled: !!owner,
    refetchInterval: 2000,
  });
  return data?.filter((row) => row.state !== "sending").length;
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
      return await client.fetchQuery(options);
    } catch {
      toast.error("Dispatch could not read the queue.");
    }
  };
  return {
    refresh,
    mutationFn: changeQueue,
    onSuccess(result: Result, input: Parameters<typeof changeQueue>[0]) {
      if (result.ok && input.action === "remove")
        client.setQueryData(["queue-receipt", input.row.id], "removed");
    },
    onSettled: async (result: Result | undefined) => {
      if (!result || (!result.ok && result.status !== 409))
        toast.error("Dispatch could not change the queue.");
      await refresh(result);
    },
  };
}

/** A reload loses file bytes, so only the text can identify the pending draft. */
function draftSend(session: string) {
  const key = "dsp.send." + session;
  return {
    read() {
      try {
        const raw = window.sessionStorage.getItem(key);
        const text =
          window.sessionStorage.getItem("dsp.draft." + session) ?? "";
        if (raw && raw.length >= 36 && raw.slice(36) === text)
          return { id: raw.slice(0, 36), text };
      } catch {
        return;
      }
    },
    save(id?: string, text = "") {
      try {
        if (id) window.sessionStorage.setItem(key, id + text);
        else window.sessionStorage.removeItem(key);
      } catch {
        return;
      }
    },
  };
}

/** A missing draft receipt can predate storage. Only look up removals after a listed row disappears. */
export function useRemovedCopies(ids: string[]) {
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["queue-receipt", id],
      queryFn: () => queueState(id),
      retry: false,
      networkMode: "always" as const,
    })),
  });
  return ids.filter(
    (_, i) => results[i].data === "removed" || results[i].data === "missing",
  );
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
  const draft = draftSend(sessionId);
  const [saved, reset] = useState(() => (enabled ? draft.read() : undefined));
  const receipt = useQuery({
    queryKey: ["draft-receipt", saved?.id],
    enabled: !!saved,
    retry: false,
    networkMode: "always",
    queryFn: async () => {
      const id = saved?.id ?? "";
      const state = await queueState(id);
      if (state === "missing" || state === "removed") return state;
      const rows = await options.refresh(undefined);
      return state === "delivered" || rows?.some((row) => row.id === id)
        ? state
        : "missing";
    },
    refetchInterval: ({ state }) =>
      !state.data || state.data === "missing" ? 2000 : false,
  });
  const accepted =
    saved &&
    !receipt.isPending &&
    receipt.data !== "removed" &&
    ((receipt.data && receipt.data !== "missing") ||
      data?.some((row) => row.id === saved.id));
  const [hidden, hide] = useState<string>();
  const retry = useRef<{ key: string; id: string; started: number } | null>(
    null,
  );
  if (!enabled) return undefined;
  return {
    rows: data,
    hidden: hidden ?? (accepted ? undefined : saved?.id),
    accepted: accepted ? saved?.text : undefined,
    mutate,
    refresh: options.refresh,
    uncertain(id: string, text: string) {
      hide(undefined);
      reset({ id, text });
    },
    begin(text: string, files: SessionAttachmentUpload[]) {
      const key = JSON.stringify([sessionId, text, files]);
      if (retry.current?.key !== key)
        retry.current = {
          key,
          id:
            !retry.current &&
            saved?.text === text &&
            draft.read()?.id === saved.id
              ? saved.id
              : crypto.randomUUID(),
          started: Date.now(),
        };
      draft.save(retry.current.id, text);
      reset(undefined);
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
                updatedAt: retry.current?.started,
                position: rows.length,
                reason: null,
                holdId: null,
              },
            ],
      );
    },
    stored: () => {
      draft.save();
      reset(undefined);
      retry.current = null;
      hide(undefined);
    },
  };
}
