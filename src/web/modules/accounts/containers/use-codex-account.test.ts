import { AccountPopover } from "@/modules/accounts/components/AccountPopover";
import { DEFAULT_USAGE_THRESHOLDS } from "../../../../shared/usage-thresholds.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import { settingsModelOptions } from "../../../../shared/session-model.js";
import { composerAccountView } from "../../../../shared/composer-account.js";
import { accountsKeys, useAccountsQuery } from "@/queries/accounts-queries";
import { ChainList } from "@/modules/accounts/components/ChainList";
import { accountsAttentionCount } from "@/modules/accounts/domain/accounts-attention";
import {
  codexQueryOptions,
  useCodexAccount,
} from "@/modules/accounts/queries/codex-queries";
import { AccountsHeaderContainer } from "./AccountChipContainer.js";

test("only the accounts module imports the Codex query or fetches its routes", () => {
  for (const file of globSync("src/web/**/*.{ts,tsx}")) {
    if (
      file.startsWith("src/web/modules/accounts/") ||
      file.endsWith(".test.ts")
    )
      continue;
    assert.doesNotMatch(
      readFileSync(file, "utf8"),
      /codex-(?:queries|api)|\/api\/providers\/codex\//,
      file,
    );
  }
});

const ids = ["default", "team"];
const accounts: ClaudeAccountSummary[] = ids.map((id, position) => ({
  id,
  displayName: id,
  position,
  isDefault: position === 0,
  orgName: "",
  subscriptionType: "",
  usage: { status: "unavailable", windows: [], fetchedAt: null },
  state: position === 0 ? "available" : "needs-login",
  buckets: [],
  limitedUntil: null,
  inUse: position === 0,
}));

test("a limited Codex login never changes the header, attention count, chat home composer or chain", () => {
  const client = new QueryClient();
  client.setQueryData(codexQueryOptions().queryKey, {
    state: "ready",
    version: null,
    usage: { atLimit: true },
  });
  client.setQueryData(accountsKeys.list, {
    accounts,
    activeId: "default",
    chain: { exhausted: null },
  });
  function Probe() {
    const data = useAccountsQuery().data;
    const codex = useCodexAccount();
    assert.equal(codex.account?.usage?.atLimit, true);
    assert.ok(data);
    assert.equal(accountsAttentionCount(data), 1);
    const now = new Date();
    const home = composerAccountView({
      accounts: data.accounts,
      sessionId: undefined,
      accountId: undefined,
      pendingId: undefined,
      now,
    });
    assert.deepEqual(
      home.options.map((o) => o.id),
      ids,
    );
    return createElement(ChainList, {
      accounts: data.accounts,
      now: now.getTime(),
      saving: false,
      onChange: () => {},
    });
  }
  const render = (child: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, child));
  assert.match(render(createElement(AccountsHeaderContainer)), />2<\/span>/);
  const chain = render(createElement(Probe));
  assert.doesNotMatch(chain, /codex/i);
  assert.equal(chain.match(/data-testid="chain-account-name"/g)?.length, 2);
  client.clear();
});

test("model choices all belong to Claude", () => {
  const models = settingsModelOptions();
  assert.ok(models.length > 0);
  for (const model of models) assert.match(model.value, /^claude-/);
});

test("the chip popover lists exactly the Claude logins", () => {
  const popup = AccountPopover({
    accounts,
    activeId: "default",
    side: "top",
    now: 0,
    thresholds: DEFAULT_USAGE_THRESHOLDS,
    refreshingId: null,
    notice: null,
    onRefresh: () => {},
    onSwitch: () => {},
    onOpenAccounts: () => {},
    onCloseAutoFocus: () => {},
  });
  const content = renderToStaticMarkup(
    (popup.props as { children: ReactNode }).children,
  );
  assert.deepEqual(
    Array.from(
      content.matchAll(/data-account-id="([^"]+)"/g),
      (match) => match[1],
    ),
    ids,
  );
  assert.doesNotMatch(content, /codex/i);
});
