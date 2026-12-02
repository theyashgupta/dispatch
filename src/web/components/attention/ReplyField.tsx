import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const REPLY_LIMIT = 500;

interface ReplyFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  disabled: boolean;
  sending: boolean;
  describedBy?: string | null;
  sendLabel?: string;
  children?: ReactNode;
}

export function ReplyField({
  id,
  label,
  value,
  onChange,
  onSend,
  disabled,
  sending,
  describedBy = null,
  sendLabel = "Send reply",
  children,
}: ReplyFieldProps) {
  return (
    <>
      <Field>
        <Label htmlFor={id} className="sr-only">
          {label}
        </Label>
        <Textarea
          id={id}
          value={value}
          placeholder={label}
          onChange={(event) => onChange(event.target.value)}
        />
        {value.length > REPLY_LIMIT && (
          <FieldDescription>
            {value.length} of {REPLY_LIMIT} characters. A longer reply goes as a
            file.
          </FieldDescription>
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-(--space-sm)">
        <Button
          type="button"
          variant="secondary"
          size="md"
          disabled={disabled || sending || value.trim() === ""}
          aria-describedby={describedBy ?? undefined}
          onClick={onSend}
        >
          {sendLabel}
        </Button>
        {children}
      </div>
    </>
  );
}
