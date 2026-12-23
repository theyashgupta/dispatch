import {
  TRANSCRIPT_PAGE_MAX,
  TRANSCRIPT_TEXT_MAX,
} from "./transcript-events.js";
import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "./transcript-events.js";

type AssistantEvent = Extract<ChatEvent, { type: "assistant" }>;

export function readChatEvent(data: unknown): AssistantEvent | null {
  if (!data || typeof data !== "object") return null;
  const { type, id, seq, text, partial, ended, at, parent } = data as Record<
    string,
    unknown
  >;
  if (
    type !== "assistant" ||
    typeof id !== "string" ||
    !id ||
    typeof text !== "string" ||
    typeof seq !== "number" ||
    !Number.isSafeInteger(seq) ||
    (partial !== undefined && typeof partial !== "boolean") ||
    (ended !== undefined && typeof ended !== "boolean") ||
    parent != null
  )
    return null;
  return {
    type,
    id,
    text: partial ? text.slice(0, TRANSCRIPT_TEXT_MAX) : text,
    seq,
    ...(partial === undefined ? {} : { partial }),
    ...(ended === true ? { ended } : {}),
    ...(typeof at === "string" ? { at } : {}),
  };
}

export function isPartialAnswer(
  event: ChatEvent,
): event is AssistantEvent & { partial: true } {
  return event.type === "assistant" && event.partial === true;
}

type ChatPage = TranscriptPage & {
  handoffs?: readonly { live: string; saved: string }[];
};

function normalized(text: string) {
  return text
    .replace(/\n\[truncated\]\s*$/, "")
    .trim()
    .replace(/\s+/g, " ");
}

/** A short answer can be saved before its first display hook arrives. User events need strict ordering. */
function newer(saved: ChatEvent, answer: AssistantEvent, allowanceMs = 0) {
  const written = Date.parse(saved.at ?? "");
  const started = Date.parse(answer.at ?? "");
  return Number.isFinite(written) && Number.isFinite(started)
    ? written >= started - allowanceMs
    : saved.seq >= answer.seq;
}

/** Only one live answer can claim a saved row, even when several answers start alike. */
function reconcile(page: ChatPage, answers: AssistantEvent[]): ChatPage {
  if (!answers.length) return page;
  const events = [...page.events];
  const handoffs = [...(page.handoffs ?? [])];
  const claimed = new Set(handoffs.map((pair) => pair.saved));
  let lastUser = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === "user" && events[i].parent === undefined) {
      lastUser = i;
      break;
    }
  }
  for (const answer of answers) {
    if (handoffs.some((pair) => pair.live === answer.id)) continue;
    const text = normalized(answer.text);
    if (!text) continue;
    const user = page.events[lastUser];
    if (user && newer(user, answer)) {
      handoffs.push({ live: answer.id, saved: user.id });
      continue;
    }
    const saved = page.events.find(
      (row, index) =>
        index > lastUser &&
        row.parent === undefined &&
        row.type === "assistant" &&
        !claimed.has(row.id) &&
        newer(row, answer, 2_000) &&
        normalized(row.text).startsWith(text),
    );
    if (saved) {
      claimed.add(saved.id);
      handoffs.push({ live: answer.id, saved: saved.id });
    } else if (!events.some((row) => row.id === answer.id)) events.push(answer);
  }
  return {
    ...page,
    events,
    ...(handoffs.length
      ? { handoffs: handoffs.slice(-TRANSCRIPT_PAGE_MAX) }
      : {}),
  };
}

export function keepLiveChat(pages: TranscriptPage[], id: string | null) {
  const head = pages[0];
  if (!head) return pages;
  const events = head.events.filter(
    (event) => !isPartialAnswer(event) || event.id === id,
  );
  return events.length === head.events.length
    ? pages
    : [{ ...head, events }, ...pages.slice(1)];
}

/** Live rows share the next disk sequence until a saved event arrives. Updates keep their original boundary. */
export function mergeChatEvent(
  pages: TranscriptPage[],
  event: AssistantEvent,
): TranscriptPage[] {
  const head = pages[0];
  if (!head) return pages;
  const index = head.events.findIndex((item) => item.id === event.id);
  const existing = head.events[index];
  if (
    existing &&
    (existing.type !== "assistant" || (event.partial && !existing.partial))
  )
    return pages;
  const events = head.events.filter((row) => !isPartialAnswer(row));
  const seq =
    existing?.seq ?? Math.max(event.seq, (events.at(-1)?.seq ?? -1) + 1);
  const item = { ...event, seq, ...(existing?.at ? { at: existing.at } : {}) };
  if (!event.partial) {
    const next = [...head.events];
    if (index < 0) next.push(item);
    else next[index] = item;
    return [{ ...head, events: next }, ...pages.slice(1)];
  }
  const answers: AssistantEvent[] = head.events.filter(isPartialAnswer);
  const position = answers.findIndex((row) => row.id === item.id);
  if (position < 0) answers.push(item);
  else answers[position] = item;
  return [reconcile({ ...head, events }, answers), ...pages.slice(1)];
}

export function retainPartialAnswers(
  page: TranscriptPage,
  previous?: ChatPage,
) {
  if (!previous || page.generation !== previous.generation) return page;
  return reconcile(
    previous.handoffs ? { ...page, handoffs: previous.handoffs } : page,
    previous.events.filter(isPartialAnswer),
  );
}

/**
 * Upsert the events of a stream delta into the loaded pages, newest page first.
 *
 * @remarks A known id is replaced in the page that holds it, so a tool event gains its result in place. A new event goes into the newest page in seq order, unless it is older than the loaded window while older pages exist, because the next "Load earlier" fetch brings it. Returns null when the delta is of another generation, which means the caller must refetch.
 */
export function mergeTranscriptDelta(
  pages: TranscriptPage[],
  delta: TranscriptDelta,
): TranscriptPage[] | null {
  const newest = pages[0];
  if (newest === undefined || newest.generation !== delta.generation) {
    return null;
  }
  const oldest = pages[pages.length - 1];
  const oldestSeq = oldest.events[0]?.seq;
  const next = pages.map((page) => ({ ...page, events: [...page.events] }));
  const answers = newest.events.filter(isPartialAnswer);
  if (answers.length)
    next[0].events = newest.events.filter((event) => !isPartialAnswer(event));
  const added: ChatEvent[] = [];
  for (const event of delta.events) {
    const page = next.find((p) => p.events.some((e) => e.id === event.id));
    if (page !== undefined) {
      page.events = page.events.map((e) => (e.id === event.id ? event : e));
      continue;
    }
    if (oldest.hasOlder && oldestSeq !== undefined && event.seq < oldestSeq) {
      continue;
    }
    added.push(event);
  }
  const head = next[0];
  head.events = [...head.events, ...added].sort((a, b) => a.seq - b.seq);
  head.rev = Math.max(head.rev, delta.rev);
  head.format = delta.format;
  head.usage = delta.usage ?? head.usage;
  head.found = head.found || added.length > 0;
  next[0] = reconcile(head, answers);
  return next;
}

export function chatEvents(pages: readonly TranscriptPage[]): ChatEvent[] {
  return [...pages].reverse().flatMap((page) => page.events);
}
