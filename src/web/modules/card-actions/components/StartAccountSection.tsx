import { AccountPicker } from "@/components/AccountPicker";
import { Field } from "@/components/ui/field";
import type { AccountOption } from "../../../../shared/account-options.js";
import { ModalFieldLabel } from "./ModalFieldLabel";

export interface StartAccountSectionProps {
  options: AccountOption[];
  selectedId: string;
  sourceText: string | null;
  note: string | null;
  onPick: (id: string) => void;
}

export function StartAccountSection({
  options,
  selectedId,
  sourceText,
  note,
  onPick,
}: StartAccountSectionProps) {
  if (options.length <= 1) return null;
  const selected = options.find((o) => o.id === selectedId);
  const reason = [selected?.disabledReason, selected?.preselectNote]
    .filter((part) => part != null)
    .join(". ");
  const hint = note ?? (reason === "" ? null : reason);
  return (
    <Field className="flex-none gap-1">
      <ModalFieldLabel htmlFor="start-account">Account</ModalFieldLabel>
      <AccountPicker
        id="start-account"
        label="Account"
        options={options}
        selectedId={selectedId}
        name={selected?.name ?? selectedId}
        sourceText={sourceText}
        hintId={hint === null ? null : "start-account-hint"}
        onPick={onPick}
      />
      {hint !== null && (
        <p id="start-account-hint" className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </Field>
  );
}
