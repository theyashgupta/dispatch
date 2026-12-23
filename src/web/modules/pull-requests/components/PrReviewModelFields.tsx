import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  REVIEW_EFFORTS,
  REVIEW_MODELS,
} from "@/modules/pull-requests/domain/pr-review";

interface PrReviewModelFieldsProps {
  model: string;
  effort: string;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: string) => void;
}

export function PrReviewModelFields({
  model,
  effort,
  onModelChange,
  onEffortChange,
}: PrReviewModelFieldsProps) {
  return (
    <>
      <Select value={model} onValueChange={onModelChange}>
        <SelectTrigger id="pr-review-model" aria-label="Model">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REVIEW_MODELS.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              {m.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={effort} onValueChange={onEffortChange}>
        <SelectTrigger id="pr-review-effort" aria-label="Effort">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REVIEW_EFFORTS.map((e) => (
            <SelectItem key={e.id} value={e.id}>
              {e.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
