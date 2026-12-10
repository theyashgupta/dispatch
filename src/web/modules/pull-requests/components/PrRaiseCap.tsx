import { useId } from "react";
import { LoadingButton } from "@/components/LoadingButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface PrRaiseCapProps {
  capText: string;
  capValid: boolean;
  raising: boolean;
  label: string;
  onCapTextChange: (text: string) => void;
  onRaiseCap: () => void;
}

export function PrRaiseCap({
  capText,
  capValid,
  raising,
  label,
  onCapTextChange,
  onRaiseCap,
}: PrRaiseCapProps) {
  const id = useId();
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
    </>
  );
}
