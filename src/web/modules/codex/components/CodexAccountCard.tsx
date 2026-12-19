import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import type { CodexAccountViewModel } from "../domain/codex-account-view.js";

const BADGE_TONE = {
  ok: "success",
  warn: "warning",
  error: "danger",
} as const;

interface CodexAccountCardProps {
  view: CodexAccountViewModel | null;
  loadFailed: boolean;
  checking: boolean;
  onRecheck: () => void;
}

export function CodexAccountCard({
  view,
  loadFailed,
  checking,
  onRecheck,
}: CodexAccountCardProps) {
  return (
    <Item variant="outline" className="flex-wrap">
      <ItemContent className="min-w-0 basis-60">
        <ItemTitle>
          Codex
          {view && <Badge tone={BADGE_TONE[view.tone]}>{view.badge}</Badge>}
        </ItemTitle>
        {view === null && !loadFailed && (
          <ItemDescription>Checking Codex</ItemDescription>
        )}
        {loadFailed && (
          <ItemDescription>Could not read the Codex status.</ItemDescription>
        )}
        {view?.lines.map((line) => (
          <ItemDescription key={line} className="break-words">
            {line}
          </ItemDescription>
        ))}
        {view?.hint && <ItemDescription>{view.hint}</ItemDescription>}
        {view?.modelCount && (
          <ItemDescription>{view.modelCount}</ItemDescription>
        )}
      </ItemContent>
      {(view !== null || loadFailed) && (
        <ItemActions>
          <Button
            variant="secondary"
            size="md"
            className="min-w-6"
            disabled={checking}
            onClick={onRecheck}
          >
            {checking ? "Checking" : "Recheck"}
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}
