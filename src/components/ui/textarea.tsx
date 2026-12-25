import * as React from "react";
import { useFieldControl } from "@/components/ui/field";
import { cn } from "@/lib/utils";

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** Starts at one line and follows the text, up to 15 rem. For a message, not for a long description. */
  grow?: boolean;
};

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, grow = false, ...props }, ref) => {
  const box = React.useRef<HTMLTextAreaElement>(null);
  React.useImperativeHandle(ref, () => box.current!);
  // Browsers without field-sizing get the same height from the text they hold.
  React.useLayoutEffect(() => {
    if (!grow || !box.current || CSS.supports("field-sizing", "content")) return;
    box.current.style.height = "auto";
    box.current.style.height = `${box.current.scrollHeight + 2}px`;
  }, [grow, props.value]);
  return <textarea
    className={cn(
      "flex w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-entry ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-destructive/30 disabled:cursor-not-allowed disabled:opacity-50",
      grow ? "max-h-60 min-h-control resize-none py-[calc((var(--control)-1.5rem)/2-1px)] [field-sizing:content]" : "min-h-24",
      className,
    )}
    ref={box}
    {...(grow && { rows: 1 })}
    {...useFieldControl(props)}
  />;
});
Textarea.displayName = "Textarea";

export { Textarea };
