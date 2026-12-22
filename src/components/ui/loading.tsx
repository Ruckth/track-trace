import type { ComponentProps, ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * A region that is still loading. Give lists `rows` so the page keeps its shape.
 * Pass aria-hidden when text elsewhere already announces the wait.
 */
export function Loading({ label, rows, className, "aria-hidden": hidden, ...props }: Omit<ComponentProps<"div">, "children"> & {
  label?: ReactNode;
  /** Placeholder rows instead of the spinner. The label is still announced. */
  rows?: number;
}) {
  const { t } = useI18n();
  const text = label ?? t("syncing");
  const announce = hidden ? { "aria-hidden": true } : { role: "status" };
  if (rows) return <div {...announce} className={cn("space-y-2", className)} {...props}>
    {!hidden && <span className="sr-only">{text}</span>}
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden
      className="space-y-2 rounded-xl border border-border/60 bg-card/60 p-3 motion-safe:animate-pulse">
      <div className="h-3 w-1/3 rounded bg-muted" />
      <div className={cn("h-3 rounded bg-muted", index % 2 ? "w-3/5" : "w-4/5")} />
    </div>)}
  </div>;
  return <div {...announce} className={cn("flex items-center gap-2 py-2 text-control text-muted-foreground", className)} {...props}>
    <Spinner aria-hidden /><span>{text}</span>
  </div>;
}
