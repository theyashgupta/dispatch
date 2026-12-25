export function runFailureCopy(error: unknown, agentLabel: string): string {
  if (!(error instanceof Error)) return "Could not run agent.";
  if (error.message !== "workspace-missing") return error.message;
  return `The folder of this card does not exist. Restore the folder, then press Run ${agentLabel}.`;
}
