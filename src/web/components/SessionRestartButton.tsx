import { LoadingButton } from "@/components/LoadingButton";

interface SessionRestartButtonProps {
  pending: boolean;
  disabled?: boolean;
  size?: "sm" | "md";
  label?: string;
  onRestart: () => void;
}

export function SessionRestartButton({
  pending,
  disabled,
  size,
  label,
  onRestart,
}: SessionRestartButtonProps) {
  return (
    <LoadingButton
      variant="secondary"
      size={size}
      loading={pending}
      disabled={disabled}
      onClick={onRestart}
      aria-label={label}
      data-testid="session-restart"
    >
      Restart
    </LoadingButton>
  );
}
