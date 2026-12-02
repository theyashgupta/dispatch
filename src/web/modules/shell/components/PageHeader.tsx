import type { ReactNode } from "react";
import { PageHeaderCount } from "@/components/PageHeaderCount";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  count?: number;
  titleHidden?: boolean;
  children?: ReactNode;
}

export function PageHeader({
  title,
  count,
  titleHidden = false,
  children,
}: PageHeaderProps) {
  const heading = (
    <h1
      title={title}
      tabIndex={-1}
      className={cn(
        "m-0 min-w-0 truncate font-sans text-lg font-semibold text-foreground outline-none",
        titleHidden && "sr-only",
      )}
    >
      {title}
    </h1>
  );
  if (titleHidden && children == null) return heading;
  return (
    <header
      className={cn(
        "flex h-(--page-header-height) min-w-0 shrink-0 items-center gap-2 border-b border-border bg-(--surface-column) px-4 select-none",
        titleHidden && "page-header-bare",
      )}
    >
      {heading}
      {count != null && !titleHidden && <PageHeaderCount count={count} />}
      {children}
    </header>
  );
}
