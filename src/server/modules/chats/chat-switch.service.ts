import { randomUUID } from "node:crypto";
import type { PendingSwitch } from "../../../shared/chats.js";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import { ConflictError } from "../../shared/errors/index.js";
import { checkedInput } from "../../services/orchestration/session-input.js";
import {
  openSwitchStream,
  streamModelState,
  type StreamLaunch,
} from "../../services/orchestration/stream-session.js";
import { prepareHandoff } from "../handoff/index.js";
import type { lookupProvider, UserContent } from "../providers/index.js";
import type { ChatRow } from "./data/index.js";

function withContext(prefix: string, content: UserContent): UserContent {
  if (typeof content === "string") return prefix + content;
  const [first, ...rest] = content;
  if (first?.type === "text")
    return [{ type: "text", text: prefix + first.text }, ...rest];
  return [{ type: "text", text: prefix }, ...content];
}

/**
 * Keep the prior provider until the replacement opens and the packet passes inspection.
 * @remarks Adapted from T3 Code ProviderSwitchService and ContextHandoffDelivery (MIT). A lost acknowledgement requires a new native session.
 */
export async function switchChat(
  chat: ChatRow,
  key: string,
  pick: PendingSwitch,
  text: string,
  uploads: SessionAttachmentUpload[],
  tools: {
    lookupProvider: typeof lookupProvider;
    validate: () => Promise<void>;
    stop: () => Promise<void>;
    launch: (
      target: ChatRow,
      resumeId?: string,
      newId?: string,
    ) => Promise<StreamLaunch>;
    commit: (target: ChatRow) => Promise<void>;
  },
) {
  const { provider, modelChoice } = pick;
  const prepared = await prepareHandoff(
    chat,
    provider,
    text,
    modelChoice?.model ?? provider,
    streamModelState(key)?.model ?? undefined,
  ).catch((error: unknown) => {
    if (error instanceof Error && /^Secret in \w+ \d+$/.test(error.message))
      throw new ConflictError("handoff-secret", {
        reason: error.message,
        message: error.message,
      });
    throw error;
  });
  await checkedInput(text, uploads, chat.folder, "stream", provider);
  const adapter = tools.lookupProvider(provider);
  const { state } = await adapter.detect();
  if (state !== "ready") {
    const reason = `${adapter.label} is not ready (${state}).`;
    throw new ConflictError("provider-not-ready", { reason, message: reason });
  }
  await tools.validate();
  const { resumeId } = prepared;
  const freshId = provider === "claude" && !resumeId ? randomUUID() : undefined;
  const target = {
    ...chat,
    provider,
    modelChoice,
    claudeSessionId: resumeId ?? freshId,
  };
  await tools.stop();
  const launch = await tools.launch(target, resumeId, freshId);
  try {
    const stream = await openSwitchStream(
      chat.id,
      key,
      launch,
      adapter,
      {
        provider,
        modelChoice,
        claudeSessionId: resumeId ?? freshId,
        terminal: false,
        turnLost: false,
        cost: chat.cost,
      },
      !!resumeId,
    );
    const nativeId = stream.child.nativeId || freshId || "";
    const delivery = prepared.record(
      nativeId,
      streamModelState(key)?.model ?? undefined,
    );

    target.handoffSegments = delivery.count;
    if (launch.accountId) target.claudeAccountId = launch.accountId;
    await tools.commit({ ...target, claudeSessionId: nativeId });
    const { context } = delivery;
    if (!context) {
      stream.activate();
      return;
    }
    if (
      provider === "codex" &&
      (await stream.child
        .injectItems?.(context, delivery.items)
        .catch((error: unknown) => {
          delivery.finish(false);
          throw error;
        }))
    ) {
      delivery.finish(true);
      stream.activate();
      return;
    }
    stream.activate(async (content, send) => {
      const prefix = delivery.inline();
      try {
        const result = await send(withContext(prefix, content));
        delivery.finish(true);
        return result;
      } catch (error) {
        delivery.finish(false);
        throw error;
      }
    });
  } catch (error) {
    await tools.stop();
    throw error;
  }
}
