import type { UsageThresholds } from "../../../../shared/usage-thresholds.js";
import { CodexAccountRow } from "@/modules/accounts/components/CodexAccountRow";
import { useCodexAccount } from "@/modules/accounts/queries/codex-queries";

interface CodexAccountContainerProps {
  now: number;
  thresholds: UsageThresholds;
}

export function CodexAccountContainer(props: CodexAccountContainerProps) {
  const codex = useCodexAccount();
  return <CodexAccountRow {...props} {...codex} />;
}
