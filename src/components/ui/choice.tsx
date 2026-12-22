import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

type ChoiceProps = Omit<ComponentProps<"input">, "type" | "size"> & {
  type?: "checkbox" | "radio";
  /** Quiet text at the end of the row, such as a count. */
  detail?: ReactNode;
};

/** A checkbox or radio row. The whole row is the target. Use `role="switch"` for settings that apply at once. */
export function Choice({ type = "checkbox", detail, className, children, ...props }: ChoiceProps) {
  return <label data-slot="choice" className={cn("flex min-h-control-sm min-w-0 cursor-pointer items-center gap-2 rounded-lg text-control has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", className)}>
    <input type={type} className="size-4 shrink-0 accent-primary outline-none" {...props} />
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    {detail !== undefined && <span className="ms-auto shrink-0 text-xs tabular-nums text-muted-foreground">{detail}</span>}
  </label>;
}
