import type { SessionUsage } from "../../../../shared/session-usage.js";
import type {
  isTranscriptPath,
  isInsideRoot,
  resolveTranscriptPath,
  readTranscriptFrom,
  readTranscriptLines,
  readTranscriptTail,
  listSubagents,
  createTranscriptMapper,
  TranscriptMapper,
  transcriptTurnEnded,
} from "../utils/index.js";

type UsagePatch = Partial<
  Pick<
    SessionUsage,
    | "tokens"
    | "model"
    | "branch"
    | "folder"
    | "permissionMode"
    | "contextMax"
    | "windows"
  >
> & { at?: string };

export interface ProviderHistory {
  readonly isPath: typeof isTranscriptPath;
  readonly isInsideRoot: typeof isInsideRoot;
  readonly resolvePath: typeof resolveTranscriptPath;
  readonly readFrom: typeof readTranscriptFrom;
  readonly readLines: typeof readTranscriptLines;
  readonly readTail: typeof readTranscriptTail;
  readonly subagents: typeof listSubagents;
  readonly mapper: (
    opts: Parameters<typeof createTranscriptMapper>[0] & {
      onStoppedAnswer?: (id: string) => void;
    },
  ) => TranscriptMapper;
  readonly usage: (
    line: string,
    known?: Pick<SessionUsage, "startedAt" | "folder" | "branch">,
  ) => UsagePatch | null;
  readonly turnEnded: typeof transcriptTurnEnded;
}
