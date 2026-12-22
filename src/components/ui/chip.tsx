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

/** The same tone as a light tint behind its own text. */
export const toneTint: Record<Tone, string> = {
  neutral: "bg-muted-foreground/10 text-muted-foreground",
  primary: "bg-primary/10 text-primary",
  slate: "bg-tone-slate/10 text-tone-slate",
  red: "bg-tone-red/10 text-tone-red",
  orange: "bg-tone-orange/10 text-tone-orange",
  amber: "bg-tone-amber/10 text-tone-amber",
  green: "bg-tone-green/10 text-tone-green",
  emerald: "bg-tone-emerald/10 text-tone-emerald",
  sky: "bg-tone-sky/10 text-tone-sky",
  blue: "bg-tone-blue/10 text-tone-blue",
  indigo: "bg-tone-indigo/10 text-tone-indigo",
  violet: "bg-tone-violet/10 text-tone-violet",
};

/** A short fact in a 20 px box: a tag, an urgency band, a count or a state. */
export function Chip({ tone = "neutral", icon: Icon, className, children, ...props }: ComponentProps<"span"> & { tone?: Tone; icon?: LucideIcon }) {
  return <span className={cn("inline-flex min-h-5 min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 text-xs font-medium", toneTint[tone], className)} {...props}>
    {Icon && <Icon aria-hidden className="size-3 shrink-0" />}{children}
  </span>;
}
