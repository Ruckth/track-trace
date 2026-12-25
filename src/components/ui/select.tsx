import type { ComponentProps } from "react";
import { ChevronDown } from "lucide-react";
import { useFieldControl } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/** The platform's own picker with the shared field look. `className` sizes the control, not the text inside. */
export function Select({ className, ...props }: ComponentProps<"select">) {
  return <span data-slot="select" className={cn("relative grid w-full min-w-0", className)}>
    <select
      className="border border-input bg-transparent h-control w-full min-w-0 cursor-pointer appearance-none truncate rounded-lg pl-2.5 pr-8 text-entry text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive"
      {...useFieldControl(props)}
    />
    <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
  </span>;
}
