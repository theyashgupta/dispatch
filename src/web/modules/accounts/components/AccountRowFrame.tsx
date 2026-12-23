import type { ReactNode } from "react";
import { Item, ItemContent } from "@/components/ui/item";

interface AccountRowFrameProps {
  accountId?: string;
  children: ReactNode;
  actions: ReactNode;
}

export function AccountRowFrame({
  accountId,
  children,
  actions,
}: AccountRowFrameProps) {
  return (
    <Item
      variant="outline"
      size="sm"
      className="gap-2 bg-card p-2 text-foreground"
      data-account-id={accountId}
    >
      <ItemContent className="max-w-full min-w-40 flex-auto gap-1">
        {children}
      </ItemContent>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        {actions}
      </div>
    </Item>
  );
}
