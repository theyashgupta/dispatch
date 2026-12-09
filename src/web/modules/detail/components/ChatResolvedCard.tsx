import { ShieldCheck, ShieldX } from "lucide-react";
import type { ChatEventBody } from "../../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import type { ResolvedCard } from "@/modules/detail/domain/chat-resolved";
import { ChatDisclosure } from "./ChatDisclosure";
import { ChatToolDetail, TOOL_HUE, TOOL_ICON } from "./ChatToolRow";

type ToolEvent = Extract<ChatEventBody, { type: "tool" }>;

interface ChatResolvedCardProps {
  card: ResolvedCard;
  event: ToolEvent;
  running: boolean;
}

export function ChatResolvedCard({
  card,
  event,
  running,
}: ChatResolvedCardProps) {
  const Icon =
    card.kind === "permission"
      ? card.tone === "ok"
        ? ShieldCheck
        : ShieldX
      : TOOL_ICON[event.detail.kind];
  const hue = card.kind === "permission" ? null : TOOL_HUE[event.detail.kind];
  const answer = (
    <span
      className={cn(
        "shrink-0 text-sm font-medium",
        card.tone === "ok" ? "text-(--status-ok)" : "text-destructive-text",
      )}
    >
      {card.answer}
    </span>
  );
  const trailing = (
    <>
      {running && <Spinner className="size-3.5" />}
      {answer}
      {card.kind === "question" && (
        <span className="size-3.5 shrink-0" aria-hidden="true" />
      )}
    </>
  );
  return (
    <div className="-mx-(--space-sm) flex min-w-0 flex-col gap-(--space-xs) rounded-lg border border-border px-(--space-sm) py-(--space-xs)">
      {card.kind === "question" ? (
        <ChatDisclosure
          icon={<Icon className={cn("size-4", hue)} />}
          label={card.asked}
          trailing={trailing}
        />
      ) : (
        <ChatDisclosure
          icon={<Icon className={cn("size-4", hue)} />}
          label={card.asked}
          trailing={trailing}
        >
          <ChatToolDetail detail={event.detail} result={event.result} />
        </ChatDisclosure>
      )}
      {card.lines.length > 0 && (
        <dl className="m-0 ms-8 flex flex-col gap-0.5 text-sm">
          {card.lines.map((line) => (
            <div
              key={line.question}
              className="flex min-w-0 flex-wrap gap-x-(--space-sm)"
            >
              <dt className="text-muted-foreground">{line.question}</dt>
              <dd className="m-0 font-medium wrap-anywhere text-foreground">
                {line.answer}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {card.note !== null && (
        <div className="ms-8 text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {card.note}
        </div>
      )}
    </div>
  );
}
