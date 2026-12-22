import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Spinner } from "@/components/ui/spinner";
import { HintTrigger } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border text-control font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-60 aria-[busy=true]:cursor-progress [&[aria-busy=true]>svg:not([data-spinner])]:hidden [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "glass-action border-transparent bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80",
        secondary: "glass-action border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80 active:bg-secondary/70",
        outline: "aurora-control text-foreground hover:bg-muted active:bg-muted/80",
        ghost: "border-transparent hover:bg-field hover:text-foreground active:bg-muted",
        destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80",
      },
      // One height per role, from the density tokens. Wrapped labels grow the button.
      // Do not pass heights from a screen: phones and touch screens already get 44 px.
      size: {
        default: "min-h-control min-w-control px-3 py-1",
        sm: "min-h-control-sm min-w-control-sm px-2.5 py-0.5",
        icon: "size-control p-0",
        "icon-sm": "size-control-sm p-0",
      },
    },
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
  ({ className, variant, size, asChild = false, busy = false, hint, onClick, children, ...props }, ref) => {
    const shared = {
      ...props,
      ref,
      className: cn(buttonVariants({ variant, size, className })),
      ...(busy && { "aria-busy": true, "aria-disabled": true }),
      // A blocked click also stops the implicit submit of a surrounding form.
      onClick: busy ? (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault() : onClick,
    };
    if (asChild) return <Slot {...shared}>{children}</Slot>;
    const button = <button {...shared}>{busy && <Spinner data-spinner="" aria-hidden role={undefined} aria-label={undefined} />}{children}</button>;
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
