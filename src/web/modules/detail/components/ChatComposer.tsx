import { useState } from "react";
import { ArrowUp, ShieldQuestion, Square, SquareTerminal } from "lucide-react";
import { SESSION_INPUT_MAX } from "../../../../shared/orchestrator-limits.js";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  draftRefusal,
  type ComposerState,
} from "@/modules/detail/domain/composer-state";

interface ChatComposerProps {
  state: ComposerState;
  pending: boolean;
  feedback: { text: string; error: boolean } | null;
  onSend: (text: string) => Promise<boolean>;
  onOpenTerminal: () => void;
  stop?: { pending: boolean; onStop: () => void } | null;
  hint?: string | null;
}

export function ChatComposer({
  state,
  pending,
  feedback,
  onSend,
  onOpenTerminal,
  stop = null,
  hint = null,
}: ChatComposerProps) {
  const [draft, setDraft] = useState("");
  const refusal = draftRefusal(draft);
  const canSend =
    state.enabled && !pending && refusal === null && draft.trim() !== "";
  const send = () => {
    if (!canSend) return;
    const text = draft;
    void onSend(text).then((sent) => {
      if (sent) setDraft((current) => (current === text ? "" : current));
    });
  };
  const note = !state.enabled
    ? null
    : refusal !== null
      ? { text: refusal, error: true }
      : feedback;
  return (
    <div className="flex flex-col gap-(--space-sm)">
      {!state.enabled &&
        (state.permission ? (
          <Alert>
            <ShieldQuestion aria-hidden="true" />
            <AlertTitle className="line-clamp-none tracking-normal">
              {state.reason}
            </AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-(--space-sm)">
              <span>
                Answer it in the terminal. Chat cannot answer prompts.
              </span>
              <Button variant="secondary" size="sm" onClick={onOpenTerminal}>
                <SquareTerminal aria-hidden="true" />
                Open in terminal
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="text-sm text-muted-foreground">{state.reason}</div>
        ))}
      <div className="rounded-lg border border-border bg-card has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring has-[textarea[aria-invalid=true]]:border-destructive">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) {
              return;
            }
            e.preventDefault();
            send();
          }}
          disabled={!state.enabled}
          aria-label="Message Claude"
          aria-invalid={refusal !== null}
          placeholder={state.enabled ? "Reply to Claude" : undefined}
          rows={1}
          maxLength={SESSION_INPUT_MAX}
          variant="bare"
          className="max-h-50 min-h-9 resize-none px-(--space-md) pt-(--space-sm) pb-0 text-base md:text-base"
        />
        <div className="flex items-center justify-between gap-(--space-sm) py-(--space-sm) pr-(--space-sm) pl-(--space-md)">
          <div className="flex min-w-0 flex-col gap-(--space-xs)">
            {hint !== null && (
              <div role="status" className="text-xs text-muted-foreground">
                {hint}
              </div>
            )}
            {note !== null && (
              <div
                role={note.error ? "alert" : "status"}
                className={
                  note.error
                    ? "text-xs text-destructive-text"
                    : "text-xs text-muted-foreground"
                }
              >
                {note.text}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-(--space-xs)">
            {stop !== null && (
              <Button
                variant="ghost"
                size="icon-md"
                className="rounded-(--radius-pill)"
                aria-label="Stop"
                disabled={stop.pending}
                onClick={stop.onStop}
              >
                {stop.pending ? (
                  <Spinner aria-hidden={true} />
                ) : (
                  <Square aria-hidden={true} />
                )}
              </Button>
            )}
            <Button
              variant="primary"
              size="icon-md"
              className="rounded-(--radius-pill)"
              aria-label="Send"
              disabled={!canSend}
              onClick={send}
            >
              {pending ? (
                <Spinner aria-hidden={true} />
              ) : (
                <ArrowUp aria-hidden={true} />
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
