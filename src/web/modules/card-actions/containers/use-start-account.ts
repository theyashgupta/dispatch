import { useState } from "react";
import type { BoardKey } from "../../../../shared/types.js";
import type { StartAccountSectionProps } from "@/modules/card-actions/components/StartAccountSection";
import {
  accountOptions,
  startAccountChoice,
} from "@/modules/card-actions/domain/account-choice";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { useBoardListQuery } from "@/queries/board-list-queries";

export interface StartAccount {
  view: StartAccountSectionProps;
  accountId: string | undefined;
  selectedName: string;
  refresh: () => void;
}

/**
 * Own the account choice of a start dialog.
 *
 * @remarks The pick drops back to null during render when its option turns disabled or leaves the list, so the preselect shows again without an effect.
 */
export function useStartAccount(
  board: BoardKey,
  cardAccount: string | undefined,
  onInteraction: () => void,
): StartAccount {
  const accounts = useAccountsQuery();
  const boardDefault = useBoardListQuery(
    (data) =>
      data.boards.find((b) => b.key === board)?.policy.defaultAccountId ?? null,
  );
  const [picked, setPicked] = useState<string | null>(null);

  const list = accounts.data?.accounts ?? [];
  const options = accountOptions(list, new Date());
  const choice = startAccountChoice({
    options,
    picked,
    cardAccount,
    boardDefault: boardDefault.data ?? null,
    activeId: list.find((a) => a.inUse)?.id ?? "default",
  });
  if (choice.picked !== picked) setPicked(choice.picked);

  return {
    view: {
      options,
      selectedId: choice.selectedId,
      sourceText: choice.sourceText,
      onPick: (id) => {
        setPicked(id);
        onInteraction();
      },
    },
    accountId: choice.accountId,
    selectedName:
      options.find((o) => o.id === choice.selectedId)?.name ??
      choice.selectedId,
    refresh: () => void accounts.refetch(),
  };
}
