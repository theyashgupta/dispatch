import { useId } from "react";
import { LoadingButton } from "@/components/LoadingButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface PrRaiseCapProps {
  capText: string;
  capValid: boolean;
  refusal: string | null;
  raising: boolean;
  label: string;
  error?: string | null;
  onCapTextChange: (text: string) => void;
  onRaiseCap: () => void;
}

export function PrRaiseCap({
  capText,
  capValid,
  refusal,
  raising,
  label,
  error = null,
  onCapTextChange,
  onRaiseCap,
}: PrRaiseCapProps) {
  const id = useId();
  const reason = error ?? refusal;
  return (
    <>
      <div className="flex items-center gap-2">
        <Label htmlFor={id} className="text-xs text-muted-foreground">
          New cap
        </Label>
        <Input
          id={id}
          value={capText}
          aria-invalid={!capValid || undefined}
          className="w-24 font-mono"
          onChange={(event) => onCapTextChange(event.target.value)}
        />
      </div>
      <LoadingButton
        variant="primary"
        loading={raising}
        disabled={!capValid}
        onClick={onRaiseCap}
      >
        {label}
      </LoadingButton>
      <p className="m-0 basis-full text-xs text-muted-foreground">
        Dispatch checks the cap at the end of each model message.
      </p>
      {reason !== null && (
        <p
          role="alert"
          className="m-0 basis-full text-xs text-destructive-text"
        >
          {reason}
        </p>
      )}
    </>
  );
}
