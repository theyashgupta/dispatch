import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import path from "node:path";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { configDirOf } from "../../services/orchestration/supervisor-transcript.js";
import { hiddenOf } from "../../services/orchestration/session-transcript.js";
import { chatKey, getChatRow } from "../chats/index.js";
import { getHistory, clearedFrom } from "../providers/index.js";
import { readHandoff, writeHandoff } from "./data/index.js";
import { buildPacket, historyItems } from "./utils/index.js";

type Segment = ReturnType<typeof readHandoff>["segments"][number];
type Request = Parameters<typeof buildPacket>[1] & {
  chatId: string;
  nativeId: string;
};
type Receiver = (
  packet: NonNullable<ReturnType<typeof buildPacket>>,
) => Promise<void>;

export class HandoffUnsupported extends Error {
  constructor() {
    super("Receiver does not support handoff");
    this.name = "HandoffUnsupported";
  }
}

export class HandoffTranscriptMissing extends Error {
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

export function recordHandoffSegment(
  chatId: string,
  segment: Omit<Segment, "lastDelivered">,
) {
  const chat = owner(chatId);
  const state = readHandoff(chat.id);
  const { provider, nativeId, start } = segment;
  const last = state.segments.at(-1);
  if (
    last?.provider === provider &&
    last.nativeId === nativeId &&
    last.start === start
  )
    return;
  state.segments.push({ provider, nativeId, start, lastDelivered: null });
  writeHandoff(chat.id, state);
}

async function transcript(
  { provider, nativeId }: Segment,
  chat: ReturnType<typeof owner>,
  target: string,
) {
  const cwd = chat.folder;
  const configDir = configDirOf(chat);
  const stopped = new Set<string>();
  const history = getHistory(provider);
  const file = await history.resolvePath({
    cwd,
    configDir,
    claudeSessionId: nativeId,
    exact: true,
  });
  if (file === null) {
    if (nativeId !== target) throw new HandoffTranscriptMissing();
    return { events: [], stopped };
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
  const mapper = history.mapper({
    cwd,
    clearedFrom,
    hidden: hiddenOf(chatKey(chat.id)),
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
  return { events: [...events.values()], stopped };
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
    const { nativeId, start } = segment;
    const log =
      transcripts.get(nativeId) ?? (await transcript(segment, chat, target));
    transcripts.set(nativeId, log);
    const next = segments
      .slice(index + 1)
      .find((row) => row.nativeId === nativeId);
    logs.push({
      nativeId,
      stopped: log.stopped,
      events: log.events.filter(
        (event) => event.seq >= start && (!next || event.seq < next.start),
      ),
    });
  }
  return logs;
}

export async function readChatHistory(chatId: string) {
  const chat = owner(chatId);
  const { segments } = readHandoff(chatId);
  if (!segments.length) {
    const nativeId = agentSessionId(chat);
    if (!nativeId) return "";
    const provider = sessionProvider(chat);
    if (provider !== "claude" && provider !== "codex")
      throw new Error("Unknown provider");
    segments.push({ provider, nativeId, start: 0, lastDelivered: null });
  }
  const logs = await readSegments(
    segments,
    chat,
    segments.at(-1)?.nativeId ?? "",
  );
  owner(chatId);
  const history = historyItems(logs, "", null);
  const model = chat.modelChoice?.model ?? "default";
  return (
    buildPacket(history, { fromModel: model, toModel: model, message: "" })
      ?.context ?? ""
  );
}

const active = new Set<string>();

/** Claim the chat before reading transcripts so another call cannot mistake a live send for a lost one. */
export async function deliverHandoff(input: Request, send?: Receiver) {
  const { chatId, nativeId } = input;
  if (active.has(chatId)) return "busy";
  active.add(chatId);
  try {
    const chat = owner(chatId);
    const state = readHandoff(chat.id);
    const index = state.segments.length - 1;
    const target = state.segments[index];
    if (!target || target.nativeId !== nativeId)
      throw new Error("Unknown native target");
    const pending = state.deliveries.filter((row) => row.status === "pending");
    if (pending.length) {
      for (const row of pending) row.status = "unknown";
      writeHandoff(chat.id, state);
    }
    const record = state.deliveries.find((row) => row.nativeId === nativeId);
    if (record?.status === "unknown") return "unknown";
    if (record && target.lastDelivered !== null) return "delivered";
    if (!send) throw new HandoffUnsupported();
    const previous = state.segments
      .slice(0, -1)
      .reverse()
      .find((row) => row.nativeId === nativeId && row.lastDelivered !== null);
    const logs = await readSegments(state.segments, chat, nativeId);
    const history = historyItems(
      logs,
      nativeId,
      previous?.lastDelivered ?? null,
    );
    const packet = buildPacket(history, input);
    if (!packet) return "empty";
    const ready = readHandoff(owner(chatId).id);
    if (
      ready.segments.length !== state.segments.length ||
      ready.segments[index]?.nativeId !== nativeId
    )
      return "busy";
    const delivery = ready.deliveries.find((row) => row.nativeId === nativeId);
    if (delivery) delivery.status = "pending";
    else ready.deliveries.push({ nativeId, status: "pending" });
    writeHandoff(chat.id, ready);
    let status: "delivered" | "unknown";
    try {
      await send(packet);
      status = "delivered";
    } catch {
      status = "unknown";
    }
    const current = readHandoff(owner(chatId).id);
    const claim = current.deliveries.find((row) => row.nativeId === nativeId);
    const segment = current.segments[index];
    if (claim?.status !== "pending" || segment?.nativeId !== nativeId)
      return "unknown";
    claim.status = status;
    if (status === "delivered") segment.lastDelivered = history.end;
    writeHandoff(chat.id, current);
    return status;
  } finally {
    active.delete(chatId);
  }
}
