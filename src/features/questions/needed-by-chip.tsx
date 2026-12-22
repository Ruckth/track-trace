import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";
import { neededByLabel } from "./needed-by";
import { fill, useQuestionCopy } from "./question-copy";

/** When an answer is needed, for the customer and for staff. */
export function NeededBy({ at }: { at: number }) {
  const { language } = useI18n();
  const copy = useQuestionCopy();
  const due = neededByLabel(at, language, copy);
  return <Chip tone={due.late ? "red" : "amber"} className="font-semibold">
    <span className="sr-only">{fill(copy.neededBy, { x: "" })} </span><span>{due.text}</span>
  </Chip>;
}
