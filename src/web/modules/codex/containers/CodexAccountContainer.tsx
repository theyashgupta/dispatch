import { CodexAccountCard } from "../components/CodexAccountCard";
import { codexAccountView } from "../domain/codex-account-view.js";
import { useCodexStatus, useRecheckCodex } from "../queries/codex-queries.js";

export function CodexAccountContainer() {
  const status = useCodexStatus();
  const recheck = useRecheckCodex();
  return (
    <CodexAccountCard
      view={status.data ? codexAccountView(status.data) : null}
      loadFailed={(status.isError && !status.data) || recheck.isError}
      checking={recheck.isPending || status.isFetching}
      onRecheck={() => recheck.mutate()}
    />
  );
}
