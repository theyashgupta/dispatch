import { useEffect, useSyncExternalStore } from "react";
import {
  hashKey,
  infiniteQueryOptions,
  skipToken,
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { SessionActivity } from "../../shared/session-activity.js";
import type { SessionAttachmentUpload } from "../../shared/session-attachments.js";
import type {
  TranscriptDelta,
  TranscriptPage,
} from "../../shared/transcript-events.js";
import { mergeTranscriptDelta } from "../../shared/chat-merge.js";
import {
  getTranscriptPage,
  postSessionInput,
  transcriptStreamUrl,
  type ChatOwner,
} from "./transcript-api.js";

type TranscriptData = InfiniteData<TranscriptPage, number | undefined> & {
  liveDelta?: boolean;
};

interface StreamSource {
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
  close(): void;
}

export const transcriptStreamTiming = { resetRetryMs: 5_000 };

/**
 * The key prefix of a chat owner: under the card detail for a card, under its own root for a review or a chat.
 *
 * @remarks A review or chat key sits outside `pr-reviews` and `chats`, so a list poll or action never refetches the transcript.
 */
export function chatOwnerKey(owner: ChatOwner) {
  if (typeof owner === "string") return ["detail", "card", owner] as const;
  return "reviewId" in owner
    ? (["pr-review-chat", owner.reviewId] as const)
    : (["chat-session", owner.chatId] as const);
}

export const transcriptKeys = {
  pages: (owner: ChatOwner, sessionId: string) =>
    [...chatOwnerKey(owner), "transcript", sessionId] as const,
};

/** The cache key of the last live activity frame of a chat owner's session. */
export function transcriptActivityKey(owner: ChatOwner, sessionId: string) {
  return [...chatOwnerKey(owner), "activity", sessionId] as const;
}

/** Read the last live activity frame of a session, or null when the stream has none. */
export function useTranscriptActivity(
  owner: ChatOwner,
  sessionId: string | undefined,
): SessionActivity | null {
  return (
    useQuery<SessionActivity | null>({
      queryKey: transcriptActivityKey(owner, sessionId ?? ""),
      queryFn: skipToken,
      staleTime: Infinity,
    }).data ?? null
  );
}

/**
 * Build the infinite query options for a card session's transcript, newest page first.
 *
 * @remarks
 * `pages[0]` is the newest page and each next page is older, so a refetch walks from the newest
 * page through `getNextPageParam` and rebuilds every loaded page. The live stream keeps the cache
 * current, so the data never goes stale on a timer.
 */
export function transcriptQueryOptions(owner: ChatOwner, sessionId: string) {
  return infiniteQueryOptions({
    queryKey: transcriptKeys.pages(owner, sessionId),
    queryFn: ({ pageParam }) => getTranscriptPage(owner, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last: TranscriptPage) =>
      last.hasOlder ? last.events[0]?.seq : undefined,
    staleTime: Infinity,
  });
}

/** Read the loaded transcript pages of a card's active session. */
export function useTranscriptQuery(
  owner: ChatOwner,
  sessionId: string | undefined,
) {
  return useInfiniteQuery({
    ...transcriptQueryOptions(owner, sessionId ?? ""),
    enabled: sessionId !== undefined,
    select: (data: TranscriptData) => data,
  });
}

export interface ConnectTranscriptStreamOptions {
  cardId: ChatOwner;
  sessionId: string;
  queryClient: QueryClient;
  eventSource?: new (url: string) => StreamSource;
}

/**
 * Open the transcript stream of a card session and merge every delta into the cached pages.
 *
 * @remarks
 * The stream starts from the generation and rev of the cached newest page, read at open time. A
 * `reset` frame or a delta of another generation closes it, refetches the pages and reopens from the
 * new cursor, retrying every few seconds while that refetch fails. An `end` frame closes it for good. A page fetch that settles writes
 * the pages it read at its start, dropping deltas merged meanwhile, so the stream then reopens from the
 * restored rev and the server replays them.
 */
export function connectTranscriptStream(
  options: ConnectTranscriptStreamOptions,
): () => void {
  const { cardId, sessionId, queryClient } = options;
  const Source = options.eventSource ?? EventSource;
  const key = transcriptKeys.pages(cardId, sessionId);
  const hash = hashKey(key);
  let source: StreamSource | null = null;
  let disposed = false;
  let missed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const activityKey = transcriptActivityKey(cardId, sessionId);
  const clearActivity = () => queryClient.setQueryData(activityKey, null);

  const reset = () => {
    missed = false;
    clearActivity();
    source?.close();
    source = null;
    void queryClient
      .invalidateQueries({ queryKey: key, exact: true })
      .then(() => {
        if (disposed) return;
        if (queryClient.getQueryState(key)?.status !== "error") open();
        else retry = setTimeout(reset, transcriptStreamTiming.resetRetryMs);
      });
  };

  const onDelta = (event: MessageEvent) => {
    const delta = JSON.parse(event.data as string) as TranscriptDelta;
    if (queryClient.isFetching({ queryKey: key, exact: true }) > 0) {
      missed = true;
    }
    let stale = false;
    queryClient.setQueryData<TranscriptData>(key, (data) => {
      if (data === undefined) return data;
      const pages = mergeTranscriptDelta(data.pages, delta);
      if (pages === null) {
        stale = true;
        return data;
      }
      return { ...data, pages, liveDelta: !delta.replay };
    });
    if (stale) reset();
  };

  const open = () => {
    const newest = queryClient.getQueryData<TranscriptData>(key)?.pages[0];
    if (disposed || source !== null || newest === undefined) return;
    const next = new Source(
      transcriptStreamUrl(cardId, newest.generation, newest.rev),
    );
    source = next;
    next.addEventListener("delta", (event) => {
      if (source === next) onDelta(event);
    });
    next.addEventListener("activity", (event) => {
      if (source !== next) return;
      queryClient.setQueryData(
        activityKey,
        JSON.parse(event.data as string) as SessionActivity,
      );
    });
    next.addEventListener("reset", () => {
      if (source === next) reset();
    });
    next.addEventListener("end", () => {
      if (source !== next) return;
      next.close();
      source = null;
      clearActivity();
    });
  };

  const unsubscribe = queryClient.getQueryCache().subscribe((cacheEvent) => {
    if (
      cacheEvent.type !== "updated" ||
      cacheEvent.query.queryHash !== hash ||
      (cacheEvent.action.type !== "success" &&
        cacheEvent.action.type !== "error") ||
      (cacheEvent.action.type === "success" && cacheEvent.action.manual)
    ) {
      return;
    }
    const replay = missed && cacheEvent.action.type === "success";
    missed = false;
    if (!replay || source === null) return;
    source.close();
    source = null;
    open();
  });

  open();
  return () => {
    disposed = true;
    clearTimeout(retry);
    unsubscribe();
    source?.close();
    source = null;
    clearActivity();
  };
}

/** Subscribe to document visibility changes. */
function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** Whether the document is visible now. */
function documentVisible(): boolean {
  return document.visibilityState === "visible";
}

/** Whether the document is visible, re-rendering on each visibility change. */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, documentVisible, () => true);
}

/**
 * Keep a chat owner's cached transcript current while the chat is on screen.
 *
 * @remarks
 * A live session streams only while the chat is shown, the first page is loaded and the document is
 * visible, and reopening resumes from the cached rev. A session with no live tmux has no stream, so
 * each time its chat comes on screen the pages refetch once, which picks up a tail written while the
 * stream was closed. A review owner object must keep its identity across renders, or the stream reopens.
 */
export function useTranscriptStream(
  owner: ChatOwner,
  sessionId: string | undefined,
  shown: boolean,
  live: boolean,
  loaded: boolean,
): void {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  const onScreen = shown && loaded && visible;
  const streaming = onScreen && live;
  const refreshing = onScreen && !live;
  useEffect(() => {
    if (!streaming || sessionId === undefined) return;
    return connectTranscriptStream({ cardId: owner, sessionId, queryClient });
  }, [streaming, owner, sessionId, queryClient]);
  useEffect(() => {
    if (!refreshing || sessionId === undefined) return;
    void queryClient.invalidateQueries({
      queryKey: transcriptKeys.pages(owner, sessionId),
      exact: true,
    });
  }, [refreshing, owner, sessionId, queryClient]);
}

/** Send one message, with any attachments, to a card's running claude; a refusal resolves as typed data. */
export function useSendInputMutation() {
  return useMutation({
    mutationFn: ({
      cardId,
      text,
      attachments,
    }: {
      cardId: ChatOwner;
      text: string;
      attachments?: readonly SessionAttachmentUpload[];
    }) => postSessionInput(cardId, text, attachments),
  });
}
