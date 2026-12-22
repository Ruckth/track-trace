import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The thin bar alone, for a value that is already written next to it. */
export function ProgressBar({ value, className, "aria-hidden": hidden, ...props }: Omit<ComponentProps<"div">, "children"> & {
  /** 0 to 100. */
  value: number;
}) {
  const percent = Math.round(Math.min(100, Math.max(0, value)));
  return <div {...(hidden ? { "aria-hidden": true } : { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": percent })}
    className={cn("h-1.5 w-full min-w-0 overflow-hidden rounded-full bg-primary/15", className)} {...props}>
    <div className="h-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
  </div>;
}

/** The bar with its percentage, or `detail`, written beside it. */
export function Progress({ value, label, detail, className }: {
  value: number;
  /** The accessible name. */
  label: string;
  detail?: ReactNode;
  className?: string;
}) {
  return <div className={cn("flex w-full items-center gap-2", className)}>
    <ProgressBar value={value} aria-label={label} className="flex-1" />
    <span aria-hidden className="shrink-0 text-xs tabular-nums text-muted-foreground">{detail ?? `${Math.round(value)}%`}</span>
  </div>;
}
