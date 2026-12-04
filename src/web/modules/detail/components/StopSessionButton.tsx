import { Square } from "lucide-react";
import { LoadingButton } from "@/components/LoadingButton";

interface StopSessionButtonProps {
  pending: boolean;
  onStop: () => void;
}

export function StopSessionButton({ pending, onStop }: StopSessionButtonProps) {
  return (
    <LoadingButton
      variant="secondary"
      size="sm"
      loading={pending}
      onClick={onStop}
    >
      {!pending && <Square aria-hidden="true" />}
      Stop session
    </LoadingButton>
  );
}
