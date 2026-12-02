import { Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  centreReasonId,
  type CentreControl,
} from "@/modules/orchestrator/domain/centre-model";

interface CentreControlsProps {
  control: CentreControl | null;
  loading: boolean;
  onRun: (kind: CentreControl["kind"]) => void;
}

export function CentreControls({
  control,
  loading,
  onRun,
}: CentreControlsProps) {
  if (loading) return <Skeleton className="h-8 w-40 self-end" />;
  if (control === null) return null;
  const button = (
    <Button
      size="md"
      variant={control.kind === "start" ? "primary" : "secondary"}
      disabled={control.disabled}
      aria-describedby={
        control.reason === null ? undefined : centreReasonId(control.kind)
      }
      onClick={() => onRun(control.kind)}
    >
      {control.kind === "stop" && <Square aria-hidden="true" />}
      {control.label}
    </Button>
  );
  return control.tooltip === null ? (
    button
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent>{control.tooltip}</TooltipContent>
    </Tooltip>
  );
}
