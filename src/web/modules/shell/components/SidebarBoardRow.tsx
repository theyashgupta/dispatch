import type { ReactNode } from "react";
import { formatCount } from "../../../../shared/format-count.js";
import type { BoardKey } from "../../../../shared/types.js";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import {
  attentionLabel,
  liveText,
  type SwitcherItem,
} from "@/modules/shell/domain/board-switcher";

export const BOARD_ROW_CLASS =
  "font-medium text-base text-muted-foreground hover:text-muted-foreground data-[active=true]:hover:text-(--accent-text)";

export function SidebarBoardRow({
  item,
  showStatus,
  tinted,
  onOpen,
  children,
}: {
  item: SwitcherItem;
  showStatus: boolean;
  tinted: boolean;
  onOpen: (key: BoardKey) => void;
  children?: ReactNode;
}) {
  const live = showStatus ? liveText(item.liveCards) : null;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={item.selected && tinted}
        aria-current={item.selected ? "true" : undefined}
        className={cn(
          BOARD_ROW_CLASS,
          item.selected &&
            !tinted &&
            "font-semibold text-foreground hover:text-foreground",
        )}
        onClick={() => onOpen(item.key)}
      >
        <span className="min-w-0 flex-1 truncate" title={item.name}>
          {item.name}
        </span>
        {showStatus && item.attention > 0 ? (
          <Badge tone="accent" aria-label={attentionLabel(item.attention)}>
            {formatCount(item.attention)}
          </Badge>
        ) : null}
        {live !== null ? (
          <span className="shrink-0 text-xs text-muted-foreground">{live}</span>
        ) : null}
      </SidebarMenuButton>
      {children}
    </SidebarMenuItem>
  );
}
