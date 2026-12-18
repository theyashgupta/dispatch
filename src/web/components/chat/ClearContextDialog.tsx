import { ConfirmDialog } from "@/components/ConfirmDialog";

interface ClearContextDialogProps {
  confirm: { onConfirm: () => void; onClose: () => void } | null;
}

export function ClearContextDialog({ confirm }: ClearContextDialogProps) {
  if (confirm === null) return null;
  return (
    <ConfirmDialog
      label="Clear context"
      title="Clear context?"
      description="A turn is running. The context clears after it ends. Earlier messages stay on screen above the divider."
      cancelLabel="Cancel"
      confirmLabel="Clear context"
      pending={false}
      onClose={confirm.onClose}
      onConfirm={confirm.onConfirm}
    />
  );
}
