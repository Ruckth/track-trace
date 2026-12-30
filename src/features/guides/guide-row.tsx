import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** The question of a ready answer, which opens and closes what stands under it. */
export function GuideRow({ question, open, onToggle, children }: { question: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return <li>
    <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-control w-full items-center gap-2 py-1.5 text-left text-sm font-medium">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{question}</span>
      <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")} />
    </button>
    {open && children}
  </li>;
}
