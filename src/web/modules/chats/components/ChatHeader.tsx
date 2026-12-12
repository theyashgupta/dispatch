interface ChatHeaderProps {
  title: string;
  folder: string;
  permission: string;
}

export function ChatHeader({ title, folder, permission }: ChatHeaderProps) {
  return (
    <div className="flex min-w-0 shrink-0 flex-col gap-(--space-xs) border-b border-border px-(--space-lg) py-(--space-sm)">
      <h2 className="m-0 truncate text-base font-semibold text-foreground">
        {title}
      </h2>
      <p className="m-0 flex min-w-0 flex-wrap gap-x-(--space-sm) text-xs text-muted-foreground">
        <span className="min-w-0 truncate" title={folder}>
          Folder: {folder}
        </span>
        <span aria-hidden="true">·</span>
        <span>{permission}</span>
      </p>
    </div>
  );
}
