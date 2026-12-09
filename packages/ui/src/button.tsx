import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn.ts";

export const buttonVariants = cva(
  // A pill, flat: the identity's button. Pressed, it gives way a little (`scale`); only what
  // changes is transitioned.
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[background-color,border-color,color,scale] duration-150 ease-out active:scale-[0.97] motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklab,var(--primary)_86%,var(--background))]",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary)_88%,var(--foreground))]",
        // The line darkens under the pointer, and the fill stays the surface's.
        outline:
          "border border-border-strong bg-surface text-surface-foreground hover:border-foreground data-[state=open]:border-foreground",
        ghost: "hover:bg-muted data-[state=open]:bg-muted",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-[color-mix(in_oklab,var(--destructive)_88%,var(--foreground))]",
        link: "ui-link rounded-sm",
      },
      size: {
        // With an icon first, the start padding steps in: the icon's own box already holds air.
        md: "h-9 px-4 has-[>svg:first-child]:ps-3",
        sm: "h-8 px-3.5 text-[0.8125rem] has-[>svg:first-child]:ps-2.5",
        lg: "h-11 px-6 text-[0.9375rem] has-[>svg:first-child]:ps-5",
        icon: "size-9",
        "icon-sm": "size-8",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot.Root : "button";
    return (
      <Comp
        ref={ref}
        data-slot="button"
        className={cn(buttonVariants({ variant, size }), className)}
        {...(asChild ? {} : { type: type ?? "button" })}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
