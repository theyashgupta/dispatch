import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:bg-(--hover-button-primary) active:bg-(--pressed-button-primary)",
        secondary:
          "border border-(--border-strong) bg-card text-foreground hover:bg-accent active:bg-(--pressed-card-hover)",
        ghost:
          "text-muted-foreground hover:bg-accent hover:text-foreground active:bg-(--pressed-card-hover)",
        danger:
          "bg-destructive-fill text-on-danger hover:bg-(--hover-button-danger) active:bg-(--pressed-button-danger)",
        link: "h-auto p-0 text-(--accent-text) underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-7 gap-1.5 px-2.5 [&_svg:not([class*='size-'])]:size-3 [&_svg[role=status]]:size-3",
        md: "h-8 gap-2 px-3 [&_svg:not([class*='size-'])]:size-3.5 [&_svg[role=status]]:size-3.5",
        "icon-sm":
          "size-7 [&_svg:not([class*='size-'])]:size-3.5 [&_svg[role=status]]:size-3.5",
        "icon-md":
          "size-8 [&_svg:not([class*='size-'])]:size-4 [&_svg[role=status]]:size-4",
        wrap: "h-auto min-h-8 flex-wrap gap-2 px-3 py-1.5 whitespace-normal [&_svg:not([class*='size-'])]:size-3.5 [&_svg[role=status]]:size-3.5",
      },
    },
    compoundVariants: [{ variant: "link", className: "h-auto p-0" }],
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

function Button({
  className,
  variant = "secondary",
  size = "md",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";
  const iconOnly = size === "icon-sm" || size === "icon-md";
  const ariaLabel = props["aria-label"];
  const title =
    props.title ??
    (iconOnly && ariaLabel !== undefined ? ariaLabel : undefined);

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
      title={title}
    />
  );
}

export { Button, buttonVariants };
