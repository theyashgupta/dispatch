import type {
  isTranscriptPath,
  isInsideRoot,
  resolveTranscriptPath,
  readTranscriptFrom,
  readTranscriptLines,
  readTranscriptTail,
  listSubagents,
  createTranscriptMapper,
  transcriptTurnEnded,
} from "../utils/index.js";

export interface ProviderHistory {
  readonly isPath: typeof isTranscriptPath;
  readonly isInsideRoot: typeof isInsideRoot;
  readonly resolvePath: typeof resolveTranscriptPath;
  readonly readFrom: typeof readTranscriptFrom;
  readonly readLines: typeof readTranscriptLines;
  readonly readTail: typeof readTranscriptTail;
  readonly subagents: typeof listSubagents;
  readonly mapper: typeof createTranscriptMapper;
  readonly turnEnded: typeof transcriptTurnEnded;
}
