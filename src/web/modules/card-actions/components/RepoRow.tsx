import { useRef, useState } from "react";
import type { WorkspaceRepo } from "@/modules/card-actions/domain/workspace-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface RepoRowProps {
  repo: WorkspaceRepo;
  checked: boolean;
  base: string;
  onToggle: () => void;
  onBaseChange: (base: string) => void;
  pinnedLabel?: string;
}

export function RepoRow({
  repo,
  checked,
  base,
  onToggle,
  onBaseChange,
  pinnedLabel,
}: RepoRowProps) {
  const label = repo.outsideFolder ? repo.path : repo.name;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(base);
  const draftRef = useRef(base);

  function startEdit() {
    setDraft(base);
    draftRef.current = base;
    setEditing(true);
  }

  function commit() {
    onBaseChange(draftRef.current);
    setEditing(false);
  }

  function cancel() {
    draftRef.current = base;
    setDraft(base);
    setEditing(false);
  }

  return (
    <div className="flex items-center gap-2">
      <Label className="min-w-0 flex-auto cursor-pointer gap-2 text-base leading-(--line-body) font-normal">
        <Checkbox
          checked={pinnedLabel !== undefined || checked}
          disabled={pinnedLabel !== undefined}
          onCheckedChange={onToggle}
          className="cursor-pointer"
        />
        <span className={repo.outsideFolder ? "break-all" : "truncate"}>
          {label}
        </span>
        {pinnedLabel !== undefined && (
          <Badge tone="accent">{pinnedLabel}</Badge>
        )}
      </Label>
      <div className="ml-auto shrink-0">
        {pinnedLabel !== undefined ? (
          <span className="px-2 font-mono text-sm text-muted-foreground">
            {base}
          </span>
        ) : editing ? (
          <Input
            ref={(el) => {
              if (el && document.activeElement !== el) el.focus();
            }}
            value={draft}
            data-escape-local=""
            aria-label={`Edit base branch for ${label}`}
            onChange={(e) => {
              setDraft(e.target.value);
              draftRef.current = e.target.value;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancel();
              }
            }}
            onBlur={commit}
            variant="surface"
            className="h-6 w-auto px-2 py-0 font-mono text-sm"
          />
        ) : (
          <Button
            variant="secondary"
            size="sm"
            aria-label={`Edit base branch for ${label}`}
            className="font-mono text-sm font-normal text-muted-foreground"
            onClick={startEdit}
          >
            {base}
          </Button>
        )}
      </div>
    </div>
  );
}
