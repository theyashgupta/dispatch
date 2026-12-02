import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface BoardTeamKeysSectionProps {
  value: string;
  error?: string;
  onChange: (value: string) => void;
}

export function BoardTeamKeysSection({
  value,
  error,
  onChange,
}: BoardTeamKeysSectionProps) {
  return (
    <Field>
      <Label htmlFor="board-settings-teams-input">Linear team keys</Label>
      <FieldDescription id="board-settings-teams-hint">
        New Linear issues of these teams go to this board.
      </FieldDescription>
      <Input
        id="board-settings-teams-input"
        className="font-mono"
        value={value}
        aria-invalid={error !== undefined}
        aria-describedby="board-settings-teams-hint board-settings-teams-help board-settings-teams-error"
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldDescription id="board-settings-teams-help">
        Separate keys with a comma.
      </FieldDescription>
      <FieldError id="board-settings-teams-error">{error}</FieldError>
    </Field>
  );
}
