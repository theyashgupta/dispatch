import { useState } from "react";
import { accountOptions } from "../../../../shared/account-options.js";
import type { BoardKey } from "../../../../shared/types.js";
import type { StartAccountSectionProps } from "@/modules/card-actions/components/StartAccountSection";
import {
  droppedPickNote,
  reviewLimitNotice,
  reviewAccountOptions,
  startAccountChoice,
} from "@/modules/card-actions/domain/account-choice";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { useBoardListQuery } from "@/queries/board-list-queries";

export interface StartAccount {
  view: StartAccountSectionProps;
  accountId: string | undefined;
  selectedName: string;
  limitNotice?: string;
  refresh: () => void;
}

/** Own the account choice of a start dialog. See docs/adr/start-account-choice.md. */
export function useStartAccount(
  board: BoardKey,
  cardAccount: string | undefined,
  cardPinned: boolean,
  onInteraction: () => void,
  review?: { account: string | undefined; limitedAccountId?: string },
): StartAccount {
  const accounts = useAccountsQuery();
  const boardDefault = useBoardListQuery(
    (data) =>
      data.boards.find((b) => b.key === board)?.policy.defaultAccountId ?? null,
  );
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [lost, setLost] = useState<string | null>(null);

  const list = accounts.data?.accounts ?? [];
  const options =
    review === undefined
      ? accountOptions(list, new Date(), cardPinned ? cardAccount : undefined)
      : reviewAccountOptions(list, new Date());
  const activeId = list.find((a) => a.inUse)?.id ?? "default";
  const choice = startAccountChoice({
    options,
    picked: picked?.id ?? null,
    cardAccount,
    boardDefault: boardDefault.data ?? null,
    activeId,
    review,
  });
  if (picked !== null && choice.picked === null) {
    setPicked(null);
    setLost(picked.name);
  }

  return {
    view: {
      options,
      selectedId: choice.selectedId,
      sourceText: choice.sourceText,
      note: lost === null ? null : droppedPickNote(lost),
      onPick: (id) => {
        setPicked({
          id,
          name: options.find((o) => o.id === id)?.name ?? id,
        });
        setLost(null);
        onInteraction();
      },
    },
    accountId: choice.accountId,
    limitNotice: review?.limitedAccountId
      ? reviewLimitNotice(options, review.limitedAccountId)
      : undefined,
    selectedName:
      options.find((o) => o.id === choice.selectedId)?.name ??
      choice.selectedId,
    refresh: () => void accounts.refetch(),
  };
}
