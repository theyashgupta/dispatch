import { sessionProvider } from "../../../shared/active-session.js";
import { randomUUID } from "node:crypto";
import {
  switchStopFailure,
  type PendingSwitch,
} from "../../../shared/chats.js";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import { ConflictError } from "../../shared/errors/index.js";
import { checkedInput } from "../../services/orchestration/session-input.js";
import {
  openSwitchStream,
  streamModelState,
  type StreamLaunch,
} from "../../services/orchestration/stream-session.js";
import {
  providerLabel,
  providerSendRefusal,
} from "../../../shared/model-picker.js";
import { HandoffSecret, prepareHandoff } from "../handoff/index.js";
import type { lookupProvider, UserContent } from "../providers/index.js";
import type { ChatRow } from "./data/index.js";

export function secretRefusal(
  chat: ChatRow,
  error: HandoffSecret,
  retry = false,
) {
  const { kind, position, relation } = error;
  const current = providerLabel(sessionProvider(chat));
  const message = retry ? "this message" : "your new message";
  const where = {
    draft: message,
    filename: `an attached file name in ${message}`,
    header: "the chat context",
    user_message: "message",
    assistant_message: "a hidden reply",
    proposed_plan: "a plan",
    error: "an error",
    run_interrupt_result: "a stop notice",
    command_execution: "a command",
    file_change: "a file change",
    dynamic_tool: "a tool call",
    web_search: "a search",
  }[kind];
  const location =
    position === undefined
      ? where
      : relation
        ? `${where} ${relation} message ${position}`
        : `message ${position}`;
  const editable = kind === "draft" || kind === "filename";
  const result = chat.pendingSwitch ? "Switch stopped" : "Message not sent";
  if (error.includesDraft) {
    const action = chat.pendingSwitch
      ? `Change your new message, or stay on ${current}.`
      : "Change your new message and send again.";
    const reason = `${result}: ${location} and your new message together look like they contain a secret. ${action}`;
    return new ConflictError("handoff-secret", { reason, message: reason });
  }
  const action = retry
    ? "Remove the secret and send a new message."
    : !chat.pendingSwitch
      ? editable
        ? "Remove the secret and send again."
        : "Start a new chat."
      : editable
        ? `Remove the secret, or stay on ${current}.`
        : `Stay on ${current}.`;
  const reason = `${result}: ${location} looks like it contains a secret. ${action}`;
  return new ConflictError("handoff-secret", { reason, message: reason });
}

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
  );
  await checkedInput(
    text,
    uploads,
    chat.folder,
    "stream",
    provider,
    provider !== sessionProvider(chat),
  );
  const adapter = tools.lookupProvider(provider);
  const { state } = await adapter.detect();
  if (state !== "ready") {
    const reason = providerSendRefusal(adapter.label, state);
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
  try {
    await tools.stop();
    await tools.lookupProvider(sessionProvider(chat)).stop?.(key);
  } catch {
    const reason = switchStopFailure(providerLabel(sessionProvider(chat)));
    throw new ConflictError("provider-stop-failed", {
      reason,
      message: reason,
    });
  }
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
    await prepared.includeGapFill();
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
      (await stream.child.injectItems?.(context, delivery.items).catch(() => {
        delivery.finish(false);
        const reason =
          "Codex could not receive the chat history. Send a new message to try again.";
        throw new ConflictError("handoff-failed", { reason, message: reason });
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
