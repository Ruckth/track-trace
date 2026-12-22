import type { ComponentProps, ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

const tones = {
  error: { icon: CircleAlert, className: "border-destructive/25 bg-destructive/10 [&>svg]:text-destructive" },
  warning: { icon: TriangleAlert, className: "border-tone-amber/30 bg-tone-amber/10 [&>svg]:text-tone-amber" },
  success: { icon: CircleCheck, className: "border-tone-emerald/30 bg-tone-emerald/10 [&>svg]:text-tone-emerald" },
  info: { icon: Info, className: "border-border/70 bg-muted/60 [&>svg]:text-muted-foreground" },
};

/** Stable, so the notice takes focus when it appears and not on every render. */
function focusOnMount(node: HTMLElement | null) { node?.focus(); }

/**
 * One message in the page: an icon, the text and an optional action.
 * Errors interrupt as an alert; the other tones wait as a status. Pass `role` to change that.
 */
export function Notice({ tone = "error", action, focus = false, className, children, ...props }: ComponentProps<"div"> & {
  tone?: keyof typeof tones;
  /** One button that resolves the message. */
  action?: ReactNode;
  /** Moves focus here when the message appears, for forms that would otherwise lose it. */
  focus?: boolean;
}) {
  const { icon: Icon, className: toneClass } = tones[tone];
  return <div data-slot="notice" role={tone === "error" ? "alert" : "status"} {...(focus && { tabIndex: -1, ref: focusOnMount })}
    className={cn("flex flex-wrap items-start gap-x-2 gap-y-1.5 rounded-lg border px-2.5 py-1.5 text-control text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring", toneClass, className)} {...props}>
    <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
    <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{children}</div>
    {action && <div className="-my-1 flex shrink-0 flex-wrap gap-1.5">{action}</div>}
  </div>;
}
