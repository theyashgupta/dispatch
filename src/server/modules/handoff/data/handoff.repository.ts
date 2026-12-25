import { boardRepository } from "../../../store/board-repository.js";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CLAUDE_SESSION_ID } from "../../../../shared/claude-session-id.js";
import { DISPATCH_DIR } from "../../../shared/config/index.js";

export function getChatRow(id: string) {
  return boardRepository.getChat(id);
}

const directory = path.join(DISPATCH_DIR, "handoff");
const guid = z.guid();
const stateSchema = z
  .object({
    segments: z.array(
      z.object({
        provider: z.enum(["claude", "codex"]),
        nativeId: z.string().regex(CLAUDE_SESSION_ID),
        start: z.int().nonnegative(),
        afterEventId: z.string().min(1).optional(),
        afterEventOffset: z.int().nonnegative().optional(),
        deliveryFailed: z.boolean().optional(),
        fromModel: z.string().optional(),
        toModel: z.string().optional(),
        block: z
          .object({
            id: z.guid(),
            size: z.int().positive(),
            digest: z.string(),
          })
          .optional(),
        optionalFile: z.boolean().optional(),
        lastDelivered: z
          .record(
            z.string().regex(CLAUDE_SESSION_ID),
            z.string().min(1).nullable(),
          )
          .nullable(),
      }),
    ),
    deliveries: z.array(
      z.object({
        nativeId: z.string(),
        status: z.enum(["pending", "delivered", "unknown"]),
      }),
    ),
  })
  .refine(({ segments, deliveries }) => {
    const owners = new Map<string, { provider: string; start: number }>();
    const seen = new Set<string>();
    for (const { provider, nativeId, start } of segments) {
      if (provider === "codex" && !guid.safeParse(nativeId).success)
        return false;
      const previous = owners.get(nativeId);
      if (
        previous &&
        (previous.provider !== provider || start < previous.start)
      )
        return false;
      owners.set(nativeId, { provider, start });
    }
    for (const { lastDelivered } of segments) {
      if (
        lastDelivered &&
        Object.keys(lastDelivered).some((id) => !owners.has(id))
      )
        return false;
    }
    for (const { nativeId } of deliveries) {
      if (!owners.has(nativeId) || seen.has(nativeId)) return false;
      seen.add(nativeId);
    }
    return true;
  });

type State = z.infer<typeof stateSchema>;

function validated(value: unknown): State {
  const parsed = stateSchema.safeParse(value);
  if (!parsed.success) throw new Error("Invalid handoff records");
  return parsed.data;
}

function location(chatId: string) {
  if (!/^[\w-]{1,128}$/.test(chatId)) throw new Error("Invalid chat id");
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error("Invalid handoff directory");
  return path.join(directory, chatId + ".json");
}

export function readHandoff(chatId: string): State {
  const file = location(chatId);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { segments: [], deliveries: [] };
  if (!stat.isFile()) throw new Error("Invalid handoff file");
  const data = fs.readFileSync(file, "utf8");
  try {
    return validated(JSON.parse(data));
  } catch {
    throw new Error("Invalid handoff records");
  }
}

/** Open descriptors keep unlinked logs available until the chat row deletion commits. */
export async function deleteHandoffFiles(
  chatId: string,
  logs: string[],
  removeRecords: () => void,
  deleteRow: () => Promise<void>,
) {
  const handoff = location(chatId);
  const retained = new Map<string, number>();
  try {
    for (const file of [...logs, handoff]) {
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
        retained.set(
          file,
          fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW),
        );
      }
    }
    removeRecords();
    fs.rmSync(handoff, { force: true });
    await deleteRow();
  } catch (error) {
    for (const [file, fd] of retained) {
      if (!fs.lstatSync(file, { throwIfNoEntry: false }))
        fs.writeFileSync(file, fs.readFileSync(fd), {
          flag: "wx",
          mode: 0o600,
        });
    }
    throw error;
  } finally {
    for (const fd of retained.values()) fs.closeSync(fd);
  }
}

export function writeHandoff(chatId: string, state: State) {
  const file = location(chatId);
  const data = JSON.stringify(validated(state));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
  const temp = path.join(directory, randomUUID() + ".tmp");
  try {
    fs.writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
