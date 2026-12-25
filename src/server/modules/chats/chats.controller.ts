import { fileSearchHandlers } from "../file-search/index.js";
import { stopCount, holdBody } from "../chat-queue/index.js";
import { chatRepository } from "./chat-worktree.service.js";
import { Router, type Request } from "express";
import { HttpError } from "../../shared/errors/index.js";
import {
  assertUserFetch,
  httpErrorHandler,
  orFail,
  parseOrThrow,
  requireUserFetch,
} from "../../shared/http/index.js";
import { choiceBodySchema } from "../../routes/session-model.route.js";
import { inputBodySchema } from "../../routes/session-input.route.js";
import {
  answerSchema,
  requestIdSchema,
} from "../../routes/session-stream.route.js";
import {
  pageQuerySchema,
  serveTranscriptStream,
} from "../../routes/session-transcript.route.js";
import {
  answerChat,
  requireChat,
  chatCommandList,
  chatModelState,
  chatRecord,
  chatStreamStatus,
  chatTranscriptKey,
  chatTranscriptPage,
  interruptChat,
  moveChatAccount,
  sendChatInput,
  setChatModel,
} from "./chat-stream.service.js";
import {
  chatScratchFiles,
  chatWorktreeStatus,
  chatTicketDraft,
  createChat,
  deleteChat,
  getChat,
  listChats,
  makeChatTicket,
  readChatSettings,
  saveChatSettings,
  updateChat,
  updateChatPermission,
} from "./chats.service.js";
import {
  chatAccountSchema,
  chatModelSchema,
  chatParamsSchema,
  chatPermissionSchema,
  chatSettingsSchema,
  createChatSchema,
  deleteChatSchema,
  repositoryQuerySchema,
  makeTicketSchema,
  updateChatSchema,
  type ChatAccountResponse,
  type ChatInputResponse,
  type ChatInterruptResponse,
  type ChatScratch,
  type MakeTicketResponse,
} from "./dto/index.js";

export const chatsRouter = Router({ caseSensitive: true });

function assertPermissionFetch(req: Request) {
  assertUserFetch(req);
  if (
    req.headers["x-dispatch-token"] !== undefined ||
    req.headers.authorization !== undefined
  )
    throw new HttpError(403, "answer-needs-user");
}

function chatId(params: unknown): string {
  return parseOrThrow(chatParamsSchema, params).id;
}

chatsRouter.get("/config/chats", (_req, res) => {
  res.status(200).json(readChatSettings());
});

chatsRouter.put("/config/chats", (req, res) => {
  const settings = parseOrThrow(chatSettingsSchema, req.body);
  res.status(200).json(saveChatSettings(settings));
});

chatsRouter.get("/chats", (_req, res) => {
  res.status(200).json(listChats());
});

chatsRouter.post("/chats", async (req, res) => {
  const body: unknown = req.body;
  if (
    body &&
    typeof body === "object" &&
    "permissionMode" in body &&
    body.permissionMode !== "ask"
  )
    assertPermissionFetch(req);
  const input = parseOrThrow(createChatSchema, body);
  res
    .status(200)
    .json(
      await orFail(
        "chat-create-failed",
        () => createChat(input),
        "[chats] create failed:",
      ),
    );
});

chatsRouter.get("/chats/repository", async (req, res) => {
  const { folder } = parseOrThrow(repositoryQuerySchema, req.query);
  res.status(200).json(await chatRepository(folder));
});

chatsRouter.get("/chats/:id/worktree", async (req, res) => {
  res.status(200).json(await chatWorktreeStatus(chatId(req.params)));
});

chatsRouter.get("/chats/:id", (req, res) => {
  res.status(200).json(getChat(chatId(req.params)));
});

chatsRouter.put("/chats/:id/permission-mode", async (req, res) => {
  assertPermissionFetch(req);
  const id = chatId(req.params);
  const { permissionMode } = parseOrThrow(chatPermissionSchema, req.body);
  const chat = await orFail("chat-permission-save-failed", () =>
    updateChatPermission(id, permissionMode),
  );
  res.status(200).json(chat);
});

chatsRouter.patch("/chats/:id", async (req, res) => {
  const id = chatId(req.params);
  const input = parseOrThrow(updateChatSchema, req.body);
  res.status(200).json(await updateChat(id, input));
});

chatsRouter.delete("/chats/:id", async (req, res) => {
  const id = chatId(req.params);
  const input = parseOrThrow(deleteChatSchema, req.query);
  const result = await orFail(
    "chat-delete-failed",
    () => deleteChat(id, input),
    "[chats] delete failed:",
  );
  if (result) res.status(200).json(result);
  else res.status(204).end();
});

chatsRouter.get("/chats/:id/scratch", async (req, res) => {
  const body: ChatScratch = {
    files: await chatScratchFiles(chatId(req.params)),
  };
  res.status(200).json(body);
});

chatsRouter.get("/chats/:id/ticket-draft", async (req, res) => {
  res.status(200).json(await chatTicketDraft(chatId(req.params)));
});

chatsRouter.post("/chats/:id/ticket", async (req, res) => {
  const id = chatId(req.params);
  const input = parseOrThrow(makeTicketSchema, req.body);
  const body: MakeTicketResponse = await makeChatTicket(id, input);
  res.status(201).json(body);
});

chatsRouter.post("/chats/:id/input", async (req, res) => {
  const arrival = stopCount();
  const id = chatId(req.params);
  const {
    text,
    attachments,
    id: messageId,
    delivery,
  } = parseOrThrow(inputBodySchema, req.body);
  const body: ChatInputResponse = {
    result: await orFail(
      "chat-send-failed",
      () =>
        sendChatInput(id, text, attachments ?? [], false, {
          id: messageId,
          arrival,
          delivery,
        }),
      "[chats] send failed:",
    ),
  };
  res.status(200).json(body);
});

chatsRouter.get("/chats/:id/stream", (req, res) => {
  res.status(200).json(chatStreamStatus(chatId(req.params)));
});

chatsRouter.post(
  "/chats/:id/stream/requests/:requestId",
  requireUserFetch,
  async (req, res) => {
    const params = req.params as { id?: unknown; requestId?: unknown };
    const id = chatId({ id: params.id });
    const requestId = parseOrThrow(requestIdSchema, params.requestId);
    const answer = parseOrThrow(answerSchema, req.body);
    await answerChat(id, requestId, answer);
    res.status(204).end();
  },
);

chatsRouter.post(
  "/chats/:id/stream/interrupt",
  requireUserFetch,
  async (req, res) => {
    const body: ChatInterruptResponse = await interruptChat(
      chatId(req.params),
      parseOrThrow(holdBody, req.body ?? {}).holdId,
    );
    res.status(200).json(body);
  },
);

chatsRouter.get(
  "/chats/:id/files",
  ...fileSearchHandlers((params) => requireChat(chatId(params)).folder),
);

chatsRouter.get("/chats/:id/commands", async (req, res) => {
  res.status(200).json(await chatCommandList(chatId(req.params)));
});

chatsRouter.get("/chats/:id/model", async (req, res) => {
  res.status(200).json(await chatModelState(chatId(req.params)));
});

chatsRouter.post("/chats/:id/model", async (req, res) => {
  const id = chatId(req.params);
  const schema =
    chatRecord(id)?.provider === "codex" ? chatModelSchema : choiceBodySchema;
  const choice = parseOrThrow(schema, req.body);
  res.status(200).json({ result: await setChatModel(id, choice) });
});

chatsRouter.post("/chats/:id/account", async (req, res) => {
  const id = chatId(req.params);
  const { accountId } = parseOrThrow(chatAccountSchema, req.body);
  const body: ChatAccountResponse = {
    outcome: await moveChatAccount(id, accountId),
  };
  res.status(body.outcome === "queued" ? 202 : 200).json(body);
});

chatsRouter.get("/chats/:id/transcript", async (req, res) => {
  const id = chatId(req.params);
  const { before, limit } = parseOrThrow(pageQuerySchema, req.query);
  res.status(200).json(await chatTranscriptPage(id, { before, limit }));
});

chatsRouter.get("/chats/:id/transcript/stream", (req, res) => {
  serveTranscriptStream(req, res, chatTranscriptKey(chatId(req.params)));
});

chatsRouter.use(httpErrorHandler);
