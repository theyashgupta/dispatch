/** The PreToolUse hook reply that Claude Code reads from the stdout of the question script. */
export interface QuestionHookReply {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "allow" | "deny";
    permissionDecisionReason?: string;
    updatedInput?: Record<string, unknown>;
  };
}
