import { CalendarClock } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { neededByLabel } from "./needed-by";
import { fill, useQuestionCopy } from "./question-copy";

/** When an answer is needed, in words, for the customer and for staff. */
export function NeededBy({ at }: { at: number }) {
  const { language } = useI18n();
  const copy = useQuestionCopy();
  const due = neededByLabel(at, language, copy);
  // "Today" and "Tomorrow" stand inside a sentence here.
  const day = due.text === copy.today || due.text === copy.tomorrow ? due.text.toLowerCase() : due.text;
  return <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", due.late ? "text-tone-red" : "text-tone-amber")}>
    <CalendarClock aria-hidden className="size-3.5 shrink-0" />{due.late ? due.text : fill(copy.neededBy, { x: day })}
  </span>;
}
