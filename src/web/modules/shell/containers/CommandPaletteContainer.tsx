import { useEffect, useState } from "react";
import { useRouteContext } from "@tanstack/react-router";
import {
  SEARCH_QUERY_MIN,
  type CardSearchResult,
} from "../../../../shared/search.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { CommandPalette } from "@/modules/shell/components/CommandPalette";
import { chatCommands, type Command } from "@/modules/shell/domain/commands";
import { useChatListQuery } from "@/queries/chat-list-queries";
import { useSearchCardsQuery } from "@/queries/search-queries";

const SEARCH_DEBOUNCE_MS = 150;

export interface CommandPaletteContainerProps {
  commands: readonly Command[];
  initialGroup?: string;
  onClose: (ran: boolean) => void;
  onOpenCard: (result: CardSearchResult) => void;
  onOpenChat: (id: string) => void;
}

export function CommandPaletteContainer({
  commands,
  initialGroup,
  onClose,
  onOpenCard,
  onOpenChat,
}: CommandPaletteContainerProps) {
  const { appStore } = useRouteContext({ from: "__root__" });
  const board = useAppStore(appStore, (s) => s.board);
  const chats = useChatListQuery().data ?? [];
  const [typed, setTyped] = useState("");
  const [debounced, setDebounced] = useState("");
  const query = typed.trim();

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const search = useSearchCardsQuery(
    board,
    debounced,
    debounced.length >= SEARCH_QUERY_MIN,
  );
  const current = debounced === query && debounced.length >= SEARCH_QUERY_MIN;

  return (
    <CommandPalette
      commands={[...commands, ...chatCommands(chats, onOpenChat)]}
      initialGroup={initialGroup}
      results={current ? (search.data?.results ?? []) : []}
      searchFailed={current && search.isError}
      onQueryChange={setTyped}
      onClose={onClose}
      onOpenCard={onOpenCard}
    />
  );
}
