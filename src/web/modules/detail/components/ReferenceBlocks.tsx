import { errorCopy } from "../../../../shared/card-attention.js";
import { RotateCw } from "lucide-react";
import type { Card as CardModel } from "../../../../shared/types.js";
import { MemberRow } from "@/components/MemberRow";
import { Markdown } from "@/components/markdown/Markdown";
import { Button } from "@/components/ui/button";
import {
  PanelAlert,
  PanelMonoNotice,
  PanelMutedNotice,
} from "../../../components/chat/PanelNotice";
import { PanelSectionHeading } from "./PanelSectionHeading";
import { PrList } from "./PrList";
import { showStartRetry } from "../domain/panel-actions";

interface ReferenceBlocksProps {
  card: CardModel | null;
  members?: CardModel[];
  membersActionable: boolean;
  statusInNotice: boolean;
  reviewVerdict?: string | null;
  onRetryCleanup: (id: string) => void;
  onRetryStart: (card: CardModel) => void;
}

export function ReferenceBlocks({
  card,
  members,
  membersActionable,
  statusInNotice,
  reviewVerdict,
  onRetryCleanup,
  onRetryStart,
}: ReferenceBlocksProps) {
  const c = card;
  const startCopy =
    c?.startError != null ? errorCopy(c.startError, c.identifier) : null;
  const mixedSources =
    new Set((members ?? []).map((member) => member.source ?? "linear")).size >
    1;
  const statusShownInHeader =
    reviewVerdict != null &&
    c?.statusReason?.replace(/\s+/g, " ").trim() ===
      `Review verdict: ${reviewVerdict}`;
  return (
    <>
      {c != null &&
        c.source === "group" &&
        members != null &&
        members.length > 0 && (
          <div className="flex flex-col gap-(--space-xs)">
            <PanelSectionHeading>
              Members
              {members.length >= 2 && (
                <span className="ml-(--space-xs) font-normal">
                  {members.length}
                </span>
              )}
            </PanelSectionHeading>
            {members.map((member) => (
              <MemberRow
                key={member.id}
                member={member}
                dense={false}
                actionable={membersActionable}
                showSource={mixedSources}
              />
            ))}
          </div>
        )}

      {c != null && <PrList card={c} />}

      {c != null && c.description != null && c.description.trim() !== "" && (
        <div className="text-base leading-(--line-body) [word-break:break-word] text-foreground">
          <Markdown
            source={c.description}
            attachmentBase={`/api/cards/${encodeURIComponent(c.id)}/attachments`}
          />
        </div>
      )}

      {c?.statusReason != null &&
        c.statusReason.trim() !== "" &&
        !statusInNotice &&
        !statusShownInHeader && (
          <PanelMutedNotice label="Status">{c.statusReason}</PanelMutedNotice>
        )}

      {c?.startWarning != null && c.startWarning.trim() !== "" && (
        <PanelMutedNotice label="Start warning">
          {c.startWarning}
        </PanelMutedNotice>
      )}

      {c?.cleanupWarning != null && c.cleanupWarning.trim() !== "" && (
        <PanelMutedNotice
          label="Cleanup"
          action={
            <Button
              variant="secondary"
              size="md"
              className="self-start"
              onClick={() => onRetryCleanup(c.id)}
            >
              <RotateCw aria-hidden="true" />
              Retry cleanup
            </Button>
          }
        >
          {c.cleanupWarning}
        </PanelMutedNotice>
      )}

      {startCopy != null && c?.startError != null && (
        <div className="flex flex-col gap-(--space-sm)">
          <PanelAlert icon>{startCopy.heading}</PanelAlert>
          {startCopy.detail != null && (
            <p className="m-0 text-sm text-muted-foreground">
              {startCopy.detail}
            </p>
          )}
          <PanelMonoNotice>{c.startError.stderr}</PanelMonoNotice>
          {showStartRetry(c) && (
            <Button
              variant="secondary"
              size="md"
              className="self-start"
              onClick={() => onRetryStart(c)}
            >
              <RotateCw aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      )}
    </>
  );
}
