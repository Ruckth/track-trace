import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Spinner } from "@/components/ui/spinner";
import { HintTrigger } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "touch-area relative inline-flex max-w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-button border text-control font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-60 aria-[busy=true]:cursor-progress [&[aria-busy=true]>svg:not([data-spinner])]:hidden [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80",
        outline: "border-input/60 text-foreground hover:bg-muted",
        ghost: "border-transparent hover:bg-muted hover:text-foreground active:bg-muted",
        // An action in a line of text: Undo, Change, Show all.
        text: "border-transparent text-primary hover:bg-muted active:bg-muted",
        destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80",
      },
      // Drawn small and as wide as the words. The touch-area class keeps 44 px for a finger.
      // Do not pass heights or widths from a screen; wrapped labels grow the button.
      size: {
        default: "min-h-button min-w-button px-3.5 py-0.5",
        sm: "min-h-button-sm min-w-button-sm px-2.5 py-0",
        icon: "size-button shrink-0 p-0",
        "icon-sm": "size-button-sm shrink-0 p-0",
      },
      // For words that can be long, such as names and answers. The button grows instead of being cut off.
      wrap: { true: "whitespace-normal text-start leading-snug" },
    },
    compoundVariants: [
      { variant: "text", size: ["default", "sm"], className: "px-1.5" },
      // Icons without an edge stand side by side in toolbars, so on phones each keeps its own 44 px.
      { variant: "ghost", size: "icon", className: "size-control" },
      { variant: "ghost", size: "icon-sm", className: "size-control-sm" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner in place of the icon and ignores clicks. The button stays focusable. */
  busy?: boolean;
  /** Visible hint on hover and keyboard focus. Give icon-only buttons an accessible name too, or use IconButton. */
  hint?: string;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, wrap, asChild = false, busy = false, hint, onClick, children, ...props }, ref) => {
    const shared = {
      ...props,
      ref,
      className: cn(buttonVariants({ variant, size, wrap, className })),
      ...(busy && { "aria-busy": true, "aria-disabled": true }),
      // A blocked click also stops the implicit submit of a surrounding form.
      onClick: busy ? (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault() : onClick,
    };
    if (asChild) return <Slot {...shared}>{children}</Slot>;
    const button = <button {...shared}>{busy && <Spinner data-spinner="" aria-hidden />}{children}</button>;
    return hint ? <HintTrigger hint={hint} render={button} /> : button;
  },
);
Button.displayName = "Button";

type IconButtonProps = Omit<ButtonProps, "aria-label" | "asChild" | "size"> & {
  /** The accessible name, also shown as the hint. */
  label: string;
  size?: "default" | "sm";
};

/** An icon-only button that always has a name and a visible hint. */
const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, hint = label, size = "default", variant = "ghost", type = "button", ...props }, ref) =>
    <Button ref={ref} type={type} variant={variant} size={size === "sm" ? "icon-sm" : "icon"} aria-label={label} hint={hint} {...props} />,
);
IconButton.displayName = "IconButton";

export { Button, IconButton, buttonVariants };
