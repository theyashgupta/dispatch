import { useState } from "react";
import { Send, ShieldQuestion, SquareTerminal } from "lucide-react";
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
}

export function ChatComposer({
  state,
  pending,
  feedback,
  onSend,
  onOpenTerminal,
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
    <div className="flex flex-col gap-(--space-sm) px-(--space-lg) py-(--space-md)">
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
      <div className="flex items-end gap-(--space-sm)">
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
          variant="surface"
          className="field-sizing-content max-h-50 min-h-9 min-w-0 flex-auto resize-none px-(--space-md) py-(--space-sm) text-base md:text-base"
        />
        <Button
          variant="primary"
          size="md"
          className="h-9"
          disabled={!canSend}
          onClick={send}
        >
          {pending ? (
            <Spinner aria-hidden={true} />
          ) : (
            <Send aria-hidden={true} />
          )}
          Send
        </Button>
      </div>
      {note !== null && (
        <div
          role={note.error ? "alert" : "status"}
          className={
            note.error
              ? "text-sm text-destructive-text"
              : "text-sm text-muted-foreground"
          }
        >
          {note.text}
        </div>
      )}
    </div>
  );
}
