import { Field, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface BoardNameSectionProps {
  name: string;
  error?: string;
  onChange: (name: string) => void;
}

export function BoardNameSection({
  name,
  error,
  onChange,
}: BoardNameSectionProps) {
  return (
    <Field>
      <Label htmlFor="board-settings-name-input">Board name</Label>
      <Input
        id="board-settings-name-input"
        value={name}
        aria-invalid={error !== undefined}
        aria-describedby="board-settings-name-error"
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldError id="board-settings-name-error">{error}</FieldError>
    </Field>
  );
}
