import { ExternalLink } from "lucide-react";
import { isWebUrl } from "../../shared/web-url.js";
import type { Card } from "../../shared/types.js";
import { SourceBadge } from "@/components/badges/SourceBadge";
import { Button } from "@/components/ui/button";
import { Item } from "@/components/ui/item";
import { cn } from "@/lib/utils";

interface MemberRowProps {
  member: Card;
  dense?: boolean;
  actionable: boolean;
  showSource?: boolean;
}

export function MemberRow({
  member,
  dense = true,
  actionable,
  showSource = true,
}: MemberRowProps) {
  return (
    <Item size="sm" className="gap-1 rounded-none border-0 px-0 py-1">
      <span className="shrink-0 font-mono text-xs leading-(--line-label) font-semibold text-muted-foreground">
        {member.identifier}
      </span>
      <span
        className={cn(
          "min-w-0 flex-auto truncate font-normal text-foreground",
          dense ? "text-sm leading-(--line-label)" : "text-base",
        )}
      >
        {member.title}
      </span>
      {showSource && <SourceBadge source={member.source ?? "linear"} />}
      {actionable && member.source === "linear" && isWebUrl(member.url) && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label={`Open ${member.identifier} in Linear`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            window.open(member.url, "_blank", "noopener,noreferrer");
          }}
        >
          <ExternalLink aria-hidden="true" />
        </Button>
      )}
    </Item>
  );
}
