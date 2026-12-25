import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type Tone = "neutral" | "primary" | "slate" | "red" | "orange" | "amber" | "green" | "emerald" | "sky" | "blue" | "indigo" | "violet";

/** Text color for a tone. The values live in index.css, one per theme. */
export const toneText: Record<Tone, string> = {
  neutral: "text-muted-foreground",
  primary: "text-primary",
  slate: "text-tone-slate",
  red: "text-tone-red",
  orange: "text-tone-orange",
  amber: "text-tone-amber",
  green: "text-tone-green",
  emerald: "text-tone-emerald",
  sky: "text-tone-sky",
  blue: "text-tone-blue",
  indigo: "text-tone-indigo",
  violet: "text-tone-violet",
};

/** A short fact in a 20 px box: a tag, an urgency band, a count or a state. A thin line in its own tone holds it together. */
export function Chip({ tone = "neutral", icon: Icon, className, children, ...props }: ComponentProps<"span"> & { tone?: Tone; icon?: LucideIcon }) {
  return <span className={cn("inline-flex min-h-5 min-w-0 max-w-full items-center gap-1 rounded-md border border-[color-mix(in_srgb,currentColor_35%,transparent)] px-1.5 text-xs font-medium", toneText[tone], className)} {...props}>
    {Icon && <Icon aria-hidden className="size-3 shrink-0" />}{children}
  </span>;
}
