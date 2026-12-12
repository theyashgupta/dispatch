import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { useReturnFocus } from "@/components/ui/hooks/use-return-focus";

interface ConfirmDialogProps {
  label: string;
  contentClassName?: string;
  title: string;
  titleClassName?: string;
  description: string;
  descriptionClassName?: string;
  error?: ReactNode;
  children?: ReactNode;
  scrollBody?: boolean;
  cancelLabel: string;
  confirmLabel: string;
  confirmVariant?: "primary" | "danger";
  confirmDisabled?: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  label,
  contentClassName,
  title,
  titleClassName,
  description,
  descriptionClassName,
  error,
  children,
  scrollBody = false,
  cancelLabel,
  confirmLabel,
  confirmVariant = "primary",
  confirmDisabled = false,
  pending,
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  const returnFocus = useReturnFocus(true);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const keepFocus = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-slot="alert-dialog-overlay"]')
      ) {
        event.preventDefault();
      }
    };
    document.addEventListener("mousedown", keepFocus, true);
    return () => document.removeEventListener("mousedown", keepFocus, true);
  }, []);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hasError = Boolean(error);
  useEffect(() => {
    const body = bodyRef.current;
    if (hasError && body) body.scrollTop = body.scrollHeight;
  }, [hasError]);
  const errorAlert = error && <ErrorAlert>{error}</ErrorAlert>;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={returnFocus}
        className={cn(
          scrollBody && "flex max-h-(--dialog-max-height) flex-col",
          contentClassName,
        )}
        aria-label={label}
        aria-labelledby={undefined}
      >
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className={cn("wrap-anywhere", titleClassName)}>
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className={descriptionClassName}>
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {scrollBody ? (
          <div
            ref={bodyRef}
            className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1 py-1"
          >
            {children}
            {errorAlert}
          </div>
        ) : (
          <>
            {children}
            {errorAlert}
          </>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel
            ref={cancelRef}
            variant="secondary"
            size="md"
            aria-disabled={pending || undefined}
            className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
            onClick={(event) => {
              if (pending) event.preventDefault();
            }}
          >
            {cancelLabel}
          </AlertDialogCancel>
          <LoadingButton
            variant={confirmVariant}
            loading={pending}
            disabled={confirmDisabled}
            onClick={() => {
              cancelRef.current?.focus();
              onConfirm();
            }}
          >
            {confirmLabel}
          </LoadingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
