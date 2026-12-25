import { hash, randomUUID } from "node:crypto";
import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import path from "node:path";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { configDirOf } from "../../services/orchestration/supervisor-transcript.js";
import { matchAttachments } from "../chat-attachments/index.js";
import { hiddenOf } from "../../services/orchestration/session-transcript.js";

import {
  getHistory,
  clearedFrom,
  codexRecordPath,
} from "../providers/index.js";
import {
  deleteHandoffFiles,
  getChatRow,
  readHandoff,
  writeHandoff,
} from "./data/index.js";
import { containsSecret } from "../../shared/utils/index.js";
import {
  HandoffSecret,
  buildPacket,
  historyItems,
  isStableId,
} from "./utils/index.js";

type Segment = ReturnType<typeof readHandoff>["segments"][number];

class HandoffTranscriptMissing extends Error {
  constructor() {
    super("Missing handoff transcript");
    this.name = "HandoffTranscriptMissing";
  }
}

function owner(chatId: string) {
  const chat = getChatRow(chatId);
  if (!chat || chat.id !== chatId) throw new Error("Unknown chat");
  return chat;
}

export function deleteHandoff(
  chat: Chat,
  remove: (nativeId: string) => void,
  deleteRow: () => Promise<void>,
) {
  const ids = new Set<string>();
  const current = agentSessionId(chat);
  if (current && sessionProvider(chat) === "codex") ids.add(current);
  try {
    for (const segment of readHandoff(chat.id).segments)
      if (segment.provider === "codex") ids.add(segment.nativeId);
  } catch {
    console.warn("[handoff] Could not read segment ids during chat deletion.");
  }
  return deleteHandoffFiles(
    chat.id,
    [...ids].map(codexRecordPath),
    () => {
      for (const id of ids) remove(id);
    },
    deleteRow,
  );
}

export function recordHandoffSegment(
  chatId: string,
  segment: Omit<Segment, "lastDelivered">,
) {
  const chat = owner(chatId);
  const state =
    chat.handoffSegments === undefined ? readHandoff(chat.id) : committed(chat);
  const { provider, nativeId, start } = segment;
  const last = state.segments.at(-1);
  if (
    last?.provider === provider &&
    last.nativeId === nativeId &&
    last.start === start
  )
    return;
  state.segments.push({ ...segment, lastDelivered: null });
  writeHandoff(chat.id, state);
}

async function transcript(
  { provider, nativeId, optionalFile }: Segment,
  chat: ReturnType<typeof owner>,
  target: string,
  segments: Segment[],
) {
  const cwd = chat.folder;
  const configDir = configDirOf(chat);
  const secretBlocks = new Set<number>();
  const stopped = new Set<string>();
  const history = getHistory(provider);
  const file = await history.resolvePath({
    cwd,
    configDir,
    claudeSessionId: nativeId,
    exact: true,
  });
  if (file === null) {
    if (nativeId !== target && !optionalFile)
      throw new HandoffTranscriptMissing();
    return { events: [], stopped, secretBlocks, found: false, next: 0 };
  }
  const root =
    provider === "codex"
      ? path.join(DISPATCH_DIR, "codex-events")
      : path.join(configDir, "projects");
  if (
    !history.isPath(file) ||
    path.basename(file) !== nativeId + ".jsonl" ||
    !(await history.isInsideRoot(file, root))
  )
    throw new Error("Invalid handoff transcript");
  const key = "chat:" + chat.id;
  const mapper = history.mapper({
    cwd,
    clearedFrom,
    userText: blockReader(segments, nativeId, secretBlocks),
    hidden: hiddenOf(key),
    matchAttachments: (text, digests) => matchAttachments(key, text, digests),
    onStoppedAnswer: (id) => {
      stopped.add(id);
    },
  });
  const events = new Map<string, ChatEvent>();
  let offset = 0;
  for (;;) {
    const chunk = await history.readFrom(file, offset, 1024 * 1024);
    if (!chunk) throw new HandoffTranscriptMissing();
    for (const line of chunk.lines) {
      for (const event of mapper.push(line)) events.set(event.id, event);
    }
    if (chunk.nextOffset === offset || chunk.nextOffset >= chunk.size) break;
    offset = chunk.nextOffset;
  }
  return {
    events: [...events.values()],
    stopped,
    secretBlocks,
    found: true,
    next: mapper.state().seq,
  };
}

/** Keep trailing position-based events in the old segment when earlier lines reappear. */
function boundaryOf(log: { events: ChatEvent[]; next: number }) {
  for (let index = log.events.length - 1; index >= 0; index--) {
    const anchor = log.events[index];
    if (!isStableId(anchor.id)) continue;
    const offset = log.next - anchor.seq - 1;
    return { afterEventId: anchor.id, afterEventOffset: offset || undefined };
  }
  return {};
}

/** A resumed native transcript spans several segments, each ending at the next start for that id. */
async function readSegments(
  segments: Segment[],
  chat: ReturnType<typeof owner>,
  target: string,
) {
  const transcripts = new Map<string, Awaited<ReturnType<typeof transcript>>>();
  const logs = [];
  for (const [index, segment] of segments.entries()) {
    const { nativeId } = segment;
    const log =
      transcripts.get(nativeId) ??
      (await transcript(segment, chat, target, segments));
    transcripts.set(nativeId, log);
    const next = segments
      .slice(index + 1)
      .find((row) => row.nativeId === nativeId);
    const boundary = (row: Segment) => {
      const anchor =
        row.afterEventId && log.events.find((e) => e.id === row.afterEventId);
      return anchor ? anchor.seq + 1 + (row.afterEventOffset ?? 0) : row.start;
    };
    const start = boundary(segment);
    const end = next ? boundary(next) : Infinity;
    logs.push({
      nativeId,
      boundary: boundaryOf(log),
      stopped: log.stopped,
      secretBlocks: log.secretBlocks,
      found: log.found,
      next: log.next,
      events: log.events.filter(
        (event) => event.seq >= start && event.seq < end,
      ),
    });
  }
  return logs;
}

function blockReader(
  segments: Segment[],
  nativeId: string,
  secretBlocks?: Set<number>,
) {
  const blocks = segments.filter((s) => s.nativeId === nativeId && s.block);
  return (text: string, seq: number) => {
    if (!text.startsWith("[dispatch-handoff ")) return text;
    if (secretBlocks && containsSecret(text)) secretBlocks.add(seq);
    for (const { block } of blocks) {
      if (!block || !text.startsWith(`[dispatch-handoff ${block.id}]\n`))
        continue;
      if (hash("sha256", text.slice(0, block.size)) === block.digest)
        return text.slice(block.size);
    }
    return text;
  };
}

type Chat = ReturnType<typeof owner>;

function committed(chat: Chat) {
  const state = readHandoff(chat.id);
  state.segments = state.segments.slice(0, chat.handoffSegments ?? 0);
  state.deliveries = state.deliveries.filter((d) =>
    state.segments.some((s) => s.nativeId === d.nativeId),
  );
  return state;
}

export function needsFreshThread(chat: Chat) {
  if (!chat.handoffSegments) return false;
  const state = committed(chat);
  const id = agentSessionId(chat);
  return (
    !id ||
    state.segments.at(-1)?.nativeId !== id ||
    state.deliveries.some((d) => d.nativeId === id && d.status !== "delivered")
  );
}

export async function handoffTimeline(chat: Chat) {
  const { segments } = committed(chat);
  const configDir = configDirOf(chat);
  const files = new Map<string, Promise<string | null>>();
  const blocks = new Map<string, string>();
  for (const { provider, nativeId, block } of segments) {
    if (block) blocks.set(nativeId, block.id);
    if (!files.has(nativeId))
      files.set(
        nativeId,
        getHistory(provider).resolvePath({
          configDir,
          cwd: chat.folder,
          claudeSessionId: nativeId,
          exact: true,
        }),
      );
  }
  return Promise.all(
    segments.map(
      async ({
        nativeId,
        provider,
        start,
        afterEventId,
        afterEventOffset,
        deliveryFailed,
        fromModel,
        toModel,
      }) => ({
        afterEventId,
        afterEventOffset,
        deliveryFailed,
        nativeId,
        provider,
        start,
        fromModel,
        toModel,
        path: (await files.get(nativeId)) ?? null,
        root:
          provider === "codex"
            ? path.join(DISPATCH_DIR, "codex-events")
            : path.join(configDir, "projects"),
        blockId: blocks.get(nativeId),
        userText: blockReader(segments, nativeId),
      }),
    ),
  );
}

async function beforeClear(chat: Chat, nativeId: string) {
  const history = getHistory("claude");
  const configDir = configDirOf(chat);
  const ids = new Set([nativeId]);
  const earlier: Segment[] = [];
  while (earlier.length < 5) {
    const file = await history.resolvePath({
      configDir,
      cwd: chat.folder,
      claudeSessionId: nativeId,
      exact: true,
    });
    if (
      !file ||
      !(await history.isInsideRoot(file, path.join(configDir, "projects")))
    )
      break;
    const head = await history.readFrom(file, 0, 65536, 65536);
    const id = head?.lines.map(clearedFrom).find((value) => value !== null);
    if (!id || ids.has(id)) break;
    ids.add(id);
    earlier.unshift({
      provider: "claude",
      nativeId: id,
      start: 0,
      lastDelivered: null,
      optionalFile: true,
    });
    nativeId = id;
  }
  return earlier;
}

export async function prepareHandoff(
  chat: Chat,
  provider: Segment["provider"],
  message: string,
  toModel: string,
  liveModel?: string,
) {
  const state = committed(chat);
  const { segments, deliveries } = state;
  const from = sessionProvider(chat);
  const current = agentSessionId(chat);
  if (current && segments.at(-1)?.nativeId !== current) {
    if (!segments.length && from === "claude")
      segments.push(...(await beforeClear(chat, current)));
    segments.push({
      provider: from === "codex" ? "codex" : "claude",
      nativeId: current,
      start: 0,
      lastDelivered: null,
      optionalFile: true,
    });
  }
  for (const d of deliveries) if (d.status === "pending") d.status = "unknown";
  const prior = [...segments].reverse().find((s) => s.provider === provider);
  const logs = await readSegments(segments, chat, prior?.nativeId ?? "");
  const resumeId =
    prior &&
    from !== provider &&
    logs.some((l) => l.nativeId === prior.nativeId && l.found) &&
    !deliveries.some(
      (d) => d.nativeId === prior.nativeId && d.status === "unknown",
    )
      ? prior.nativeId
      : undefined;
  const previous = logs.find((l) => l.nativeId === resumeId);
  let start = previous?.next ?? 0;
  let boundary = previous?.boundary;
  const cursor = [...segments]
    .reverse()
    .find(
      (s) => s.nativeId === resumeId && s.lastDelivered !== null,
    )?.lastDelivered;
  const history = historyItems(
    logs,
    resumeId ?? "",
    cursor ?? (resumeId ? {} : null),
  );
  if (history.secretBlock !== null)
    throw new HandoffSecret("user_message", history.secretBlock);
  if (logs.some((log) => log.secretBlocks.size))
    throw new HandoffSecret("header");
  const fromModel = liveModel ?? chat.modelChoice?.model ?? from;
  const packet = buildPacket(history, { message, fromModel, toModel });
  return {
    resumeId,
    async includeGapFill() {
      if (!resumeId || !prior || provider !== "codex") return;
      const current = await transcript(prior, chat, resumeId, segments);
      if (current.secretBlocks.size) throw new HandoffSecret("header");
      start = current.next;
      boundary = boundaryOf(current);
    },
    record(nativeId: string, openedModel?: string) {
      if (
        !nativeId ||
        (!resumeId && segments.some((s) => s.nativeId === nativeId)) ||
        (resumeId && resumeId !== nativeId)
      )
        throw new Error("Unexpected native session");
      const segment: Segment = {
        provider,
        nativeId,
        start,
        ...boundary,
        lastDelivered: packet ? null : history.end,
        optionalFile: true,
        ...(from !== provider && {
          fromModel,
          toModel: openedModel ?? toModel,
        }),
      };
      segments.push(segment);
      let delivery = deliveries.find((d) => d.nativeId === nativeId);
      if (!delivery) {
        delivery = { nativeId, status: "pending" };
        deliveries.push(delivery);
      }
      delivery.status = packet ? "pending" : "delivered";
      writeHandoff(chat.id, state);
      function update(
        status: "unknown" | "delivered" | "pending",
        block?: Segment["block"],
      ) {
        const latest = readHandoff(chat.id);
        const row = latest.segments[segments.length - 1];
        const claim = latest.deliveries.find((d) => d.nativeId === nativeId);
        if (!claim || claim.status !== "pending" || row?.nativeId !== nativeId)
          throw new Error("Handoff changed");
        claim.status = status;
        if (block) row.block = block;
        if (status === "unknown") row.deliveryFailed = true;
        if (status === "delivered") row.lastDelivered = history.end;
        writeHandoff(chat.id, latest);
      }
      return {
        count: segments.length,
        context: packet?.context,
        items: packet?.items,
        inline() {
          const id = randomUUID();
          const prefix = `[dispatch-handoff ${id}]\n${packet?.context ?? ""}\n[/dispatch-handoff]\n\nUser message:\n`;
          update("pending", {
            id,
            size: prefix.length,
            digest: hash("sha256", prefix),
          });
          return prefix;
        },
        finish: (ok: boolean) => update(ok ? "delivered" : "unknown"),
      };
    },
  };
}
