import type { PrRow as PrRowData } from "../../../../shared/pr-rows.js";
import type { PrReviewStatus } from "../../../../shared/pr-review.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { ListItemRow } from "@/components/ListItemRow";
import { Badge } from "@/components/ui/badge";
import { reviewStatusChip } from "@/modules/pull-requests/domain/pr-review";
import { PrAuthorAvatar } from "./PrAuthorAvatar";

interface PrRowProps {
  row: PrRowData;
  status: PrReviewStatus;
  selected: boolean;
  onSelect: () => void;
}

export function PrRow({ row, status, selected, onSelect }: PrRowProps) {
  const detail = [
    `${row.repo} #${row.number}`,
    row.author,
    formatAge(row.createdAt, nowMs()),
  ]
    .filter((part) => part !== "")
    .join(" · ");
  const chip = reviewStatusChip(status);

  return (
    <ListItemRow
      id={`pr-row-${row.key}`}
      selected={selected}
      unread={row.unread}
      onSelect={onSelect}
      leading={
        <PrAuthorAvatar author={row.author} authorAvatar={row.authorAvatar} />
      }
      title={row.title}
      detail={detail}
      meta={<Badge tone={chip.tone}>{chip.label}</Badge>}
    />
  );
}
