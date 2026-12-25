import { useEffect, useRef, useState } from "react";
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
import {
  DEFAULT_AGENT_LABEL,
  type StreamStatus,
} from "../../shared/stream-session.js";
import { streamKeys } from "./stream-queries.js";
import { sendFailureCopy } from "../../shared/composer-state.js";
import {
  queuePictures,
  showsQueue,
  type Delivery,
} from "../../shared/chat-queue.js";
import type { ApiFailure } from "@/lib/http";
import type { StreamActionResult } from "./stream-api.js";
import { changeQueue, listQueue, queueState } from "./chat-queue-api.js";

const changed = "The queue changed. Look at it and try again.";
const conflicts: Record<string, string> = {
  "row-gone": "This message is no longer in the queue.",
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

export function queueMutation(
  client: QueryClient,
  owner: string,
  fallbackAgentLabel = DEFAULT_AGENT_LABEL,
) {
  const options = queueOptions(owner);
  const refresh = async (result: Result | undefined, fallback?: string) => {
    if (
      result &&
      !result.ok &&
      result.status === 409 &&
      result.error !== "steer-refused"
    ) {
      const status = client.getQueryData<StreamStatus>(
        streamKeys.status({ chatId: owner }, "chat:" + owner),
      );
      const agent = status?.agentLabel ?? fallbackAgentLabel;
      const message =
        "body" in result
          ? (result.body as { message?: string } | null)?.message
          : result.message;
      const conflict =
        result.error === "row-sent"
          ? `${agent} already has this message.`
          : conflicts[result.error ?? ""];
      toast.error(
        conflict ??
          message ??
          fallback ??
          sendFailureCopy({ ...result, reason: null }, agent),
      );
    }
    await client.cancelQueries({ queryKey: options.queryKey });
    try {
      await client.fetchQuery(options);
    } catch {
      toast.error("Dispatch could not read the queue. Try again.");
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
      if (!result || (!result.ok && result.status !== 409)) {
        const body =
          result &&
          !result.ok &&
          result.error === "invalid-attachment" &&
          "body" in result
            ? result.body
            : null;
        toast.error(
          body &&
            typeof body === "object" &&
            "reason" in body &&
            typeof body.reason === "string"
            ? body.reason
            : "Dispatch could not change the queue. Try again.",
        );
      }
      await refresh(result);
    },
  };
}

type Draft = { id: string; text: string; hadFiles: boolean };
type Snapshot = Draft & {
  files?: SessionAttachmentUpload[];
  delivery?: Delivery;
};
function draftSend(key: string, value?: Draft | null) {
  try {
    const store = window.sessionStorage;
    if (value === undefined)
      return JSON.parse(store.getItem(key) ?? "null") as Snapshot | null;
    if (value)
      store.setItem(key, JSON.stringify(value, ["id", "text", "hadFiles"]));
    else store.removeItem(key);
  } catch {
    return;
  }
}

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

export function useChatQueue(
  owner: string,
  sessionId: string,
  fallbackAgentLabel?: string,
) {
  const enabled = showsQueue(sessionId);
  const client = useQueryClient();
  const options = queueMutation(client, owner, fallbackAgentLabel);
  const { mutate } = useMutation(options);
  const { data } = useQuery({
    ...queueOptions(owner),
    enabled,
    refetchInterval: 2000,
  });
  const key = "dsp.send." + sessionId;
  const [lock, setLock] = useState(() => (enabled ? draftSend(key) : null));
  const [recovery, recover] = useState<Snapshot & { stored: boolean }>();
  const [hidden, hide] = useState<string>();
  const retry = useRef(lock);
  const refused = useRef(false);
  const started = useRef(0);
  const waiter = useRef<((ok: boolean) => void) | undefined>(undefined);
  function leave() {
    if (retry.current?.files) retry.current = null;
    waiter.current?.(false);
  }
  useEffect(() => leave, []);
  function settle(id: string, state: string | null, ok = true) {
    const current = retry.current;
    if (!current || current.id !== id) return false;
    const code = state ?? "";
    const stored = ok && /^(waiting|held|sending|failed|delivered)$/.test(code);
    const gone = /^(removed|row-gone|row-sent|refused)$/.test(code);
    const missing = !current.files && code === "missing";
    if (!stored && !gone && !missing) {
      setLock(current);
      return false;
    }
    if (!current.files) recover({ ...current, stored });
    else if (!stored) draftSend(key, null);
    retry.current = null;
    setLock(null);
    waiter.current?.(stored);
    if (!stored) hide(undefined);
    return stored;
  }
  useQuery({
    queryKey: ["draft-receipt", lock?.id],
    enabled: !!lock,
    retry: false,
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const id = lock?.id ?? "";
      const posts = client.getMutationCache().findAll({ status: "pending" });
      const state = await queueState(id);
      if (state !== "missing") await options.refresh(undefined);
      else if (posts.some((m) => (m.state.variables as Draft)?.id === id))
        return state;
      if (!signal.aborted && state) settle(id, state);
      return state;
    },
    refetchInterval: 2000,
  });
  function wait() {
    if (!retry.current) return;
    return new Promise<boolean>((r) => void (waiter.current = r));
  }
  if (!enabled) return undefined;
  return {
    rows: data,
    hidden: hidden ?? lock?.id,
    settle,
    delivery: { lock, recovery, wait, refused },
    refuse: (value: boolean) => void (refused.current = value),
    retry,
    mutate,
    refresh: options.refresh,
    begin(text: string, files: SessionAttachmentUpload[], delivery?: Delivery) {
      const id = retry.current?.id ?? crypto.randomUUID(),
        hadFiles = !!files.length;
      if (!retry.current) started.current = Date.now();
      retry.current ??= { id, text, files, hadFiles, delivery };
      draftSend(key, retry.current);
      hide(retry.current.id);
      return retry.current.id;
    },
    remember(id: string, text: string, uploads: SessionAttachmentUpload[]) {
      const files = queuePictures(uploads);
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
                updatedAt: started.current,
                position: rows.length,
                reason: null,
                holdId: null,
              },
            ],
      );
    },
    stored: () => {
      draftSend(key, null);
      recover(undefined);
      retry.current = null;
      hide(undefined);
    },
  };
}
