import type { ComponentProps, ReactNode } from "react";
import { Inbox, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Nothing to show, and what to do next. One row inside a page or dialog;
 * `page` centers it when it is all the page has.
 */
export function EmptyState({ icon: Icon = Inbox, title, hint, action, heading, headingId, page = false, className, ...props }: Omit<ComponentProps<"div">, "title" | "children"> & {
  icon?: LucideIcon;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  /** Makes the title a heading at this level. */
  heading?: 2 | 3;
  /** Lets other code move focus to the heading. */
  headingId?: string;
  page?: boolean;
}) {
  const Title = heading ? `h${heading}` as const : "p";
  return <div data-slot="empty-state" className={cn(page
    ? "aurora-panel grid min-h-60 place-content-center justify-items-center gap-3 p-6 text-center"
    : "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed p-3", className)} {...props}>
    <Icon aria-hidden className={cn("shrink-0 text-muted-foreground", page ? "size-7" : "size-5")} />
    <div className={page ? "max-w-sm" : "min-w-0 flex-1 basis-40"}>
      <Title id={headingId} tabIndex={headingId ? -1 : undefined}
        className={cn("font-medium text-foreground outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring", page ? "text-base font-semibold" : "text-control")}>{title}</Title>
      {hint && <p className={cn("text-muted-foreground", page ? "mt-1 text-control" : "text-xs")}>{hint}</p>}
    </div>
    {action}
  </div>;
}
