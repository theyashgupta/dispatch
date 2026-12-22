import { Ban, Check, Pencil } from "lucide-react";
import type {
  FindingDecision,
  ReviewFinding,
} from "../../../../shared/pr-review.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SEVERITY_LABEL } from "@/modules/pull-requests/domain/pr-review";
import { groupBySeverity } from "@/modules/pull-requests/domain/pr-review-findings";
import {
  bulkDecision,
  findingDecision,
  type PassState,
} from "@/modules/pull-requests/domain/pr-review-pass";
import { PrSeverity } from "./PrSeverity";

interface PrFindingTableProps {
  findings: readonly ReviewFinding[];
  state: PassState;
  texts: Record<string, string>;
  locked: boolean;
  onOpen?: (id: string) => void;
  onEdit?: (id: string) => void;
  onDecide: (ids: string[], decision: FindingDecision) => void;
}

const DECISIONS = [
  { value: "keep", label: "Keep", Icon: Check },
  { value: "edit", label: "Edit", Icon: Pencil },
  { value: "dismiss", label: "Dismiss", Icon: Ban },
] as const;

export function PrFindingTable({
  findings,
  state,
  texts,
  locked,
  onOpen,
  onEdit,
  onDecide,
}: PrFindingTableProps) {
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-9">
            <span className="sr-only">Severity</span>
          </TableHead>
          <TableHead className="hidden w-56 text-xs text-muted-foreground @3xl:table-cell">
            Where
          </TableHead>
          <TableHead className="text-xs text-muted-foreground">
            Comment
          </TableHead>
          <TableHead className="w-36 text-xs text-muted-foreground @xl:w-64">
            Decision
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groupBySeverity(findings).map((group) => {
          const bulk = bulkDecision(group, state);
          const verb = bulk.decision === "keep" ? "Keep" : "Dismiss";
          return [
            <TableRow
              key={group.severity}
              className="bg-(--surface-column) hover:bg-(--surface-column)"
            >
              <TableCell colSpan={2}>
                <span className="inline-flex items-center gap-2">
                  <PrSeverity severity={group.severity} />
                  <span className="text-muted-foreground tabular-nums">
                    {group.findings.length}
                  </span>
                </span>
              </TableCell>
              <TableCell className="hidden @3xl:table-cell" />
              <TableCell>
                <Button
                  size="sm"
                  disabled={bulk.ids.length === 0 || locked}
                  aria-label={`${verb} all ${bulk.ids.length} ${SEVERITY_LABEL[group.severity].toLowerCase()} findings`}
                  onClick={() => onDecide(bulk.ids, bulk.decision)}
                >
                  {verb} all {bulk.ids.length}
                </Button>
              </TableCell>
            </TableRow>,
            ...group.findings.map((finding) => {
              const where = `${finding.file}:${finding.line}`;
              const location = (
                <span className="flex min-w-0 font-mono text-xs text-muted-foreground">
                  <span dir="rtl" className="min-w-0 truncate text-left">
                    <bdi dir="ltr">{finding.file}</bdi>
                  </span>
                  <span className="shrink-0">:{finding.line}</span>
                </span>
              );
              const decision = findingDecision(finding.id, state);
              return (
                <TableRow
                  key={finding.id}
                  className={onOpen ? "cursor-pointer" : undefined}
                  onClick={() => onOpen?.(finding.id)}
                >
                  <TableCell>
                    <PrSeverity severity={finding.severity} iconOnly />
                  </TableCell>
                  <TableCell title={where} className="hidden @3xl:table-cell">
                    {location}
                  </TableCell>
                  <TableCell>
                    <span title={where} className="block @3xl:hidden">
                      {location}
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      {finding.state === "fixed" && (
                        <Badge tone="success">Fixed</Badge>
                      )}
                      {onOpen ? (
                        <Button
                          variant="ghost"
                          aria-label={`Open the finding at ${where}`}
                          className="block h-auto min-h-6 min-w-0 flex-1 truncate px-0 text-left font-normal text-foreground hover:bg-transparent"
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpen(finding.id);
                          }}
                        >
                          {texts[finding.id] ?? finding.comment}
                        </Button>
                      ) : (
                        <span className="wrap-anywhere whitespace-pre-wrap">
                          {texts[finding.id] ?? finding.comment}
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    {state.posted.has(finding.id) ? (
                      <Badge tone="neutral">Posted</Badge>
                    ) : (
                      <ToggleGroup
                        type="single"
                        variant="segmented"
                        disabled={locked}
                        aria-label={`Decision for ${where}`}
                        value={decision === "none" ? "" : decision}
                        onClick={(event) => event.stopPropagation()}
                        onValueChange={(value) => {
                          if (
                            value === "edit" ||
                            (value === "" && decision === "edit")
                          )
                            onEdit?.(finding.id);
                          else
                            onDecide(
                              [finding.id],
                              value === "keep" || value === "dismiss"
                                ? value
                                : "none",
                            );
                        }}
                      >
                        {DECISIONS.filter(
                          (d) => onEdit || d.value !== "edit",
                        ).map(({ value, label, Icon }) => (
                          <ToggleGroupItem
                            key={value}
                            value={value}
                            aria-label={label}
                            className="h-7 px-2"
                          >
                            <Icon aria-hidden="true" />
                            <span className="hidden @xl:inline">{label}</span>
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    )}
                  </TableCell>
                </TableRow>
              );
            }),
          ];
        })}
      </TableBody>
    </Table>
  );
}
