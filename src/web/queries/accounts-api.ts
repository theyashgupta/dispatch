import type {
  AccountSessionEntry,
  ChainView,
  ClaudeAccountSummary,
  SwitchableSession,
} from "../../shared/types.js";
import { http, httpError } from "@/lib/http";

export async function getAccounts(): Promise<{
  activeId: string;
  accounts: ClaudeAccountSummary[];
  sessions: AccountSessionEntry[];
  switchable: SwitchableSession[];
  chain: ChainView;
  managedDefaultOffer: boolean;
}> {
  const result = await http<{
    activeId: string;
    accounts: ClaudeAccountSummary[];
    sessions: AccountSessionEntry[];
    switchable: SwitchableSession[];
    chain: ChainView;
    managedDefaultOffer: boolean;
  }>("/api/accounts");
  if (!result.ok) {
    throw httpError("getAccounts", result);
  }
  return result.data;
}
