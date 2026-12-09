import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { fileIcon, type IconHue } from "./file-icon";

const HUE_CLASS: Record<IconHue, string> = {
  blue: "text-(--icon-blue)",
  cyan: "text-(--icon-cyan)",
  gray: "text-(--icon-gray)",
  green: "text-(--icon-green)",
  indigo: "text-(--icon-indigo)",
  mauve: "text-(--icon-mauve)",
  orange: "text-(--icon-orange)",
  pink: "text-(--icon-pink)",
  purple: "text-(--icon-purple)",
  red: "text-(--icon-red)",
  teal: "text-(--icon-teal)",
  vermilion: "text-(--icon-vermilion)",
  yellow: "text-(--icon-yellow)",
};

interface FileTypeIconProps {
  path: string;
  className?: string;
}

export function FileTypeIcon({ path, className }: FileTypeIconProps) {
  const icon = useMemo(() => fileIcon(path), [path]);
  return (
    <svg
      viewBox={icon.viewBox}
      aria-hidden="true"
      focusable="false"
      data-file-icon={icon.token}
      className={cn("size-3.5 shrink-0", HUE_CLASS[icon.hue], className)}
      dangerouslySetInnerHTML={{ __html: icon.body }}
    />
  );
}
