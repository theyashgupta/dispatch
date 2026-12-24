import { useEffect, useRef, useState } from "react";
import {
  ClipboardList,
  MessageCircleQuestion,
  PenLine,
  ShieldQuestion,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import {
  DEFAULT_AGENT_LABEL,
  STREAM_DENY_MESSAGE_MAX,
  type StreamAnswer,
  type StreamRequest,
} from "../../../shared/stream-session.js";
import { shouldFocusRequest } from "../../../shared/chat-motion.js";
import type { QuestionItem } from "../../../shared/transcript-events.js";
import { cn } from "@/lib/utils";
import { Markdown } from "@/components/markdown/Markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  denyAnswer,
  isTerminalPermission,
  visibleText,
} from "../../../shared/stream-chat.js";
import {
  advance,
  back,
  panelKey,
  pickOption,
  stepReady,
  stepTooLong,
  ANSWER_TOO_LONG,
  type QuestionDraft,
} from "../../../shared/question-steps.js";

const SCROLL_BOX =
  "max-h-60 overflow-auto rounded-md border border-border bg-(--surface-inset) px-(--space-md) py-(--space-sm)";

const TITLES: Record<StreamRequest["kind"], string> = {
  permission: "asks for permission",
  question: "asks a question",
  plan: "proposes a plan",
};

const ICONS: Record<StreamRequest["kind"], LucideIcon> = {
  permission: ShieldQuestion,
  question: MessageCircleQuestion,
  plan: ClipboardList,
};

interface ChatRequestCardProps {
  closing?: boolean;
  onClosed?: () => void;
  request: StreamRequest;
  pending: boolean;
  error: string | null;
  onAnswer: (answer: StreamAnswer) => void;
  draft: QuestionDraft;
  onDraft: (draft: QuestionDraft) => void;
  waiting: number;
  onLeave: () => void;
  readOnly?: boolean;
  onAnswerInTerminal?: () => void;
}

export function ChatRequestCard({
  closing = false,
  onClosed,
  request,
  pending,
  error,
  onAnswer,
  draft,
  onDraft,
  waiting,
  onLeave,
  readOnly = false,
  onAnswerInTerminal,
}: ChatRequestCardProps) {
  const [message, setMessage] = useState("");
  const sent = useRef(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!pending) sent.current = false;
  }, [pending, error]);
  useEffect(() => {
    const active = document.activeElement;
    const typing =
      active instanceof HTMLTextAreaElement &&
      (active.value !== "" ||
        active.hasAttribute("data-hidden-prompt") ||
        active.hasAttribute("data-replaced-answer"));
    if (shouldFocusRequest(closing, error !== null, typing))
      panel.current?.focus({ preventScroll: true });
  }, [request.id, closing, error]);
  const send = (choice: StreamAnswer) => {
    if (closing || pending || sent.current) return;
    sent.current = true;
    onLeave();
    onAnswer(choice);
  };
  const questions = request.questions ?? [];
  const q =
    request.kind === "question" && !readOnly
      ? questions.at(draft.step)
      : undefined;
  const last = draft.step >= questions.length - 1;
  const tooLong = q !== undefined && stepTooLong(draft, q);
  const ready = q !== undefined && stepReady(draft, q) && !tooLong;
  const step = () => {
    const next = advance(draft, questions);
    onDraft(next.draft);
    if (next.answer !== null) send(next.answer);
  };
  const Icon = ICONS[request.kind];
  const agent = visibleText(request.agent ?? DEFAULT_AGENT_LABEL);
  const title = agent + " " + TITLES[request.kind];
  const terminal = isTerminalPermission(request);
  const messageLabel =
    request.kind === "plan"
      ? "What to change in the plan (optional)"
      : `Tell ${agent} why (optional)`;
  return (
    <section
      ref={panel}
      inert={closing}
      onAnimationEnd={(e) => {
        if (
          closing &&
          e.target === e.currentTarget &&
          e.animationName === "modal-fade-out"
        )
          onClosed?.();
      }}
      tabIndex={-1}
      data-request-panel=""
      aria-label={title}
      onKeyDown={(e) => {
        if (
          closing ||
          e.nativeEvent.isComposing ||
          e.target instanceof HTMLTextAreaElement ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey
        )
          return;
        if (q === undefined || pending) return;
        const key = panelKey(e.key, q.options.length);
        if (key?.kind === "pick") {
          e.preventDefault();
          onDraft(pickOption(draft, q, q.options[key.index]));
        } else if (
          key?.kind === "send" &&
          (e.target === e.currentTarget ||
            ((e.target as HTMLElement).dataset.slot === "toggle-group-item" &&
              ready))
        ) {
          e.preventDefault();
          step();
        }
      }}
      className={cn(
        closing ? "animate-fade-out" : "animate-chat-rise",
        "flex max-h-112 min-h-0 flex-col gap-(--space-sm) overflow-y-auto rounded-2xl border border-(--col-needs-input) bg-card p-(--space-md) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
      )}
    >
      <div className="flex min-w-0 items-start gap-(--space-sm)">
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-(--col-needs-input)"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-(--space-xs)">
          <div className="flex min-w-0 flex-wrap items-center gap-x-(--space-sm) gap-y-(--space-xs)">
            <span className="text-sm font-semibold text-foreground">
              {title}
            </span>
            {q?.header !== undefined && <Badge tone="accent">{q.header}</Badge>}
            {questions.length > 1 && !readOnly && (
              <span
                className="text-xs text-muted-foreground tabular-nums"
                aria-label={`Question ${String(draft.step + 1)} of ${String(questions.length)}`}
              >
                {`${String(draft.step + 1)}/${String(questions.length)}`}
              </span>
            )}
            {waiting > 0 && (
              <span className="ml-auto text-xs text-muted-foreground">
                {`${String(waiting)} more waiting`}
              </span>
            )}
          </div>
          {request.kind === "permission" && (
            <div className="text-sm wrap-anywhere text-foreground">
              <span className="font-mono">{visibleText(request.toolName)}</span>
              {request.summary !== "" && (
                <span className="text-muted-foreground">
                  {" "}
                  {visibleText(request.summary)}
                </span>
              )}
              {request.folder && (
                <div>Folder: {visibleText(request.folder)}</div>
              )}
              {request.account && (
                <div>Account: {visibleText(request.account)}</div>
              )}
            </div>
          )}
        </div>
      </div>
      {terminal && (
        <div className="text-sm">
          Answer in the terminal. The chat cannot answer this request.
        </div>
      )}
      {request.kind === "permission" && request.input !== "" && (
        <pre
          className={cn(
            SCROLL_BOX,
            "m-0 font-mono text-xs leading-(--line-label) wrap-anywhere whitespace-pre-wrap text-foreground",
          )}
        >
          {visibleText(request.input)}
        </pre>
      )}
      {request.kind === "plan" && (
        <div className={cn(SCROLL_BOX, "min-w-0 text-sm wrap-anywhere")}>
          <Markdown source={request.plan ?? ""} />
        </div>
      )}
      {q !== undefined && (
        <QuestionStep
          q={q}
          draft={draft}
          pending={pending}
          onPick={(option) => onDraft(pickOption(draft, q, option))}
          onOther={onLeave}
        />
      )}
      {readOnly && request.kind === "question" && (
        <ReadOnlyQuestions questions={questions} />
      )}
      {tooLong && (
        <div role="alert" className="text-sm text-destructive-text">
          {ANSWER_TOO_LONG}
        </div>
      )}
      {request.kind !== "question" && !terminal && (
        <Textarea
          data-composer=""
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
            {request.options?.map((option) => (
              <Button
                key={option.id}
                variant="secondary"
                size="sm"
                className="@max-sm/chat:grow"
                disabled={pending}
                onClick={() =>
                  send(
                    option.id === "deny"
                      ? denyAnswer(message)
                      : { choice: option.id },
                  )
                }
              >
                {option.label}
              </Button>
            ))}
            {request.sessionRule &&
              request.options?.some((option) => option.scope === "session") && (
                <span className="text-xs text-muted-foreground">
                  For this session allows {visibleText(request.sessionRule)}
                </span>
              )}
          </>
        )}
        {request.kind === "question" && !readOnly && (
          <>
            {draft.step > 0 && (
              <Button
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={() => onDraft(back(draft))}
              >
                Back
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              disabled={pending || !ready}
              onClick={step}
            >
              {last
                ? questions.length > 1
                  ? "Send answers"
                  : "Send answer"
                : "Next"}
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
        {onAnswerInTerminal !== undefined && (
          <Button
            variant={readOnly || terminal ? "primary" : "ghost"}
            size="sm"
            disabled={pending}
            onClick={onAnswerInTerminal}
          >
            <SquareTerminal aria-hidden="true" />
            {terminal ? "Open in terminal" : "Answer in terminal"}
          </Button>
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

function ReadOnlyQuestions({ questions }: { questions: QuestionItem[] }) {
  return (
    <>
      <div className="min-h-0 overflow-y-auto">
        {questions.map((q, i) => (
          <div
            key={i}
            className="flex flex-col gap-(--space-xs) pb-(--space-sm)"
          >
            <div className="text-sm wrap-anywhere text-foreground">
              {q.question}
            </div>
            <ul className="m-0 flex list-none flex-col gap-(--space-xs) p-0 text-sm">
              {q.options.map((option, j) => (
                <li
                  key={j}
                  className="flex min-w-0 items-start gap-(--space-sm) px-(--space-sm)"
                >
                  <Kbd aria-hidden="true" className="mt-0.5">
                    {j + 1}
                  </Kbd>
                  <span className="flex min-w-0 flex-col">
                    <span className="wrap-anywhere">{option}</span>
                    {(q.descriptions?.[j] ?? "") !== "" && (
                      <span className="text-xs wrap-anywhere text-muted-foreground">
                        {q.descriptions?.[j]}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="text-sm text-muted-foreground">
        This question is open in the terminal. Answer it there.
      </div>
    </>
  );
}

interface QuestionStepProps {
  q: QuestionItem;
  draft: QuestionDraft;
  pending: boolean;
  onPick: (option: string) => void;
  onOther: () => void;
}

function QuestionStep({
  q,
  draft,
  pending,
  onPick,
  onOther,
}: QuestionStepProps) {
  const picks = draft.picks[q.question] ?? [];
  const other = draft.others[q.question] ?? "";
  const items = q.options.map((option, i) => (
    <ToggleGroupItem
      key={`${option}:${i}`}
      value={option}
      onClick={() => onPick(option)}
      className="h-auto w-full shrink justify-start gap-(--space-sm) px-(--space-sm) py-(--space-xs) text-left whitespace-normal"
    >
      <Kbd aria-hidden="true" className="mt-0.5 self-start">
        {i + 1}
      </Kbd>
      <span className="flex min-w-0 flex-col">
        <span className="wrap-anywhere">{option}</span>
        {(q.descriptions?.[i] ?? "") !== "" && (
          <span className="text-xs font-normal wrap-anywhere text-muted-foreground">
            {q.descriptions?.[i]}
          </span>
        )}
      </span>
    </ToggleGroupItem>
  ));
  const group = {
    orientation: "vertical" as const,
    variant: "segmented" as const,
    spacing: 1,
    className: "w-full flex-col items-stretch",
    "aria-label": q.question,
    disabled: pending,
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-(--space-xs) overflow-y-auto p-0.5">
      <div className="text-sm wrap-anywhere text-foreground">{q.question}</div>
      <div className="text-xs text-muted-foreground">
        {q.multiSelect ? "Pick one or more, " : "Pick one, "}
        or type your own answer below
      </div>
      <div className="flex flex-col gap-(--space-xs)">
        {q.multiSelect ? (
          <ToggleGroup type="multiple" value={[...picks]} {...group}>
            {items}
          </ToggleGroup>
        ) : (
          <ToggleGroup type="single" value={picks[0] ?? ""} {...group}>
            {items}
          </ToggleGroup>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          aria-pressed={other !== ""}
          onClick={onOther}
          className={cn(
            "h-auto min-h-8 justify-start gap-(--space-sm) px-(--space-sm) py-(--space-xs) text-left font-normal whitespace-normal",
            other !== "" && "bg-(--accent-soft) text-(--accent-text)",
          )}
        >
          <PenLine aria-hidden="true" className="mt-0.5 self-start" />
          <span className="min-w-0 wrap-anywhere">
            {other === "" ? "Other: type in the box below" : `Other: ${other}`}
          </span>
        </Button>
      </div>
    </div>
  );
}
