import { useEffect, useRef, useState } from "react";
import {
  ClipboardList,
  MessageCircleQuestion,
  ShieldQuestion,
  type LucideIcon,
} from "lucide-react";
import {
  STREAM_DENY_MESSAGE_MAX,
  type StreamAnswer,
  type StreamRequest,
} from "../../../shared/stream-session.js";
import { cn } from "@/lib/utils";
import { Markdown } from "@/components/markdown/Markdown";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { denyAnswer, questionAnswer } from "../../../shared/stream-chat.js";

const SCROLL_BOX =
  "max-h-60 overflow-auto rounded-md border border-border bg-(--surface-inset) px-(--space-md) py-(--space-sm)";

const TITLES: Record<StreamRequest["kind"], string> = {
  permission: "Claude asks for permission",
  question: "Claude asks a question",
  plan: "Claude proposes a plan",
};

const ICONS: Record<StreamRequest["kind"], LucideIcon> = {
  permission: ShieldQuestion,
  question: MessageCircleQuestion,
  plan: ClipboardList,
};

interface ChatRequestCardProps {
  request: StreamRequest;
  pending: boolean;
  error: string | null;
  onAnswer: (answer: StreamAnswer) => void;
}

export function ChatRequestCard({
  request,
  pending,
  error,
  onAnswer,
}: ChatRequestCardProps) {
  const [message, setMessage] = useState("");
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const sent = useRef(false);
  useEffect(() => {
    if (!pending) sent.current = false;
  }, [pending, error]);
  const send = (choice: StreamAnswer) => {
    if (sent.current) return;
    sent.current = true;
    onAnswer(choice);
  };
  const questions = request.questions ?? [];
  const answer =
    request.kind === "question" ? questionAnswer(questions, picks) : null;
  const Icon = ICONS[request.kind];
  const messageLabel =
    request.kind === "plan"
      ? "What to change in the plan (optional)"
      : "Tell Claude why (optional)";
  return (
    <section
      aria-label={TITLES[request.kind]}
      className="flex flex-col gap-(--space-sm) rounded-lg border border-(--col-needs-input) bg-card p-(--space-md)"
    >
      <div className="flex min-w-0 items-start gap-(--space-sm)">
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-(--col-needs-input)"
        />
        <div className="flex min-w-0 flex-col gap-(--space-xs)">
          <div className="text-sm font-semibold text-foreground">
            {TITLES[request.kind]}
          </div>
          {request.kind === "permission" && (
            <div className="text-sm wrap-anywhere text-foreground">
              <span className="font-mono">{request.toolName}</span>
              {request.summary !== "" && (
                <span className="text-muted-foreground">
                  {" "}
                  {request.summary}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
      {request.kind === "permission" && request.input !== "" && (
        <pre
          className={cn(
            SCROLL_BOX,
            "m-0 font-mono text-xs leading-(--line-label) wrap-anywhere whitespace-pre-wrap text-foreground",
          )}
        >
          {request.input}
        </pre>
      )}
      {request.kind === "plan" && (
        <div className={cn(SCROLL_BOX, "min-w-0 text-sm wrap-anywhere")}>
          <Markdown source={request.plan ?? ""} />
        </div>
      )}
      {request.kind === "question" &&
        questions.map((q) => (
          <div
            key={q.question}
            className="flex min-w-0 flex-col gap-(--space-xs)"
          >
            <div className="text-sm text-foreground">{q.question}</div>
            {q.multiSelect && (
              <div className="text-xs text-muted-foreground">
                Pick one or more
              </div>
            )}
            {q.multiSelect ? (
              <ToggleGroup
                type="multiple"
                variant="segmented"
                spacing={1}
                className="flex-wrap"
                aria-label={q.question}
                value={picks[q.question] ?? []}
                disabled={pending}
                onValueChange={(value: string[]) =>
                  setPicks((p) => ({ ...p, [q.question]: value }))
                }
              >
                {q.options.map((option) => (
                  <ToggleGroupItem key={option} value={option}>
                    {option}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : (
              <ToggleGroup
                type="single"
                variant="segmented"
                spacing={1}
                className="flex-wrap"
                aria-label={q.question}
                value={picks[q.question]?.[0] ?? ""}
                disabled={pending}
                onValueChange={(value: string) =>
                  setPicks((p) => ({
                    ...p,
                    [q.question]: value === "" ? [] : [value],
                  }))
                }
              >
                {q.options.map((option) => (
                  <ToggleGroupItem key={option} value={option}>
                    {option}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </div>
        ))}
      {request.kind !== "question" && (
        <Textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          aria-label={messageLabel}
          placeholder={messageLabel}
          rows={1}
          maxLength={STREAM_DENY_MESSAGE_MAX}
          disabled={pending}
          variant="surface"
          className="field-sizing-content max-h-30 min-h-8 resize-none px-(--space-md) py-(--space-xs) text-sm"
        />
      )}
      <div className="flex flex-wrap items-center gap-(--space-sm)">
        {request.kind === "permission" && (
          <>
            <Button
              variant="primary"
              size="sm"
              className="@max-sm/chat:grow"
              disabled={pending}
              onClick={() => send({ choice: "allow_once" })}
            >
              Allow once
            </Button>
            {request.canAllowSession && (
              <Button
                variant="secondary"
                size="sm"
                className="@max-sm/chat:grow"
                disabled={pending}
                onClick={() => send({ choice: "allow_session" })}
              >
                Allow for this session
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="@max-sm/chat:grow"
              disabled={pending}
              onClick={() => send(denyAnswer(message))}
            >
              Deny
            </Button>
            {request.sessionRule && (
              <span className="text-xs text-muted-foreground">
                For this session allows {request.sessionRule}
              </span>
            )}
          </>
        )}
        {request.kind === "question" && (
          <>
            <Button
              variant="primary"
              size="sm"
              disabled={pending || answer === null}
              onClick={() => {
                if (answer !== null) send(answer);
              }}
            >
              Send answers
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={pending}
              onClick={() => send(denyAnswer(""))}
            >
              Decline
            </Button>
          </>
        )}
        {request.kind === "plan" && (
          <>
            <Button
              variant="primary"
              size="sm"
              disabled={pending}
              onClick={() => send({ choice: "allow_once" })}
            >
              Approve
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={pending}
              onClick={() => send(denyAnswer(message))}
            >
              Keep planning
            </Button>
          </>
        )}
        {pending && <Spinner aria-hidden={true} />}
      </div>
      {error !== null && (
        <div role="alert" className="text-sm text-destructive-text">
          {error}
        </div>
      )}
    </section>
  );
}
