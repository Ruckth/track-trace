import { Check, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useQuestionCopy } from "./question-copy";

/** Yes or No for a question; thumbs for "Is it fixed?". Neither stands out: the team wants the true answer. */
export function YesNoButtons({ fixed = false, current, focusCurrent = false, busy, onAnswer }: {
  fixed?: boolean;
  /** The answer already given, while it is being changed. */
  current?: boolean;
  /** They took the place of the button that was pressed. */
  focusCurrent?: boolean;
  busy: boolean; onAnswer: (yes: boolean) => void;
}) {
  const copy = useQuestionCopy();
  const Yes = fixed ? ThumbsUp : Check;
  const No = fixed ? ThumbsDown : X;
  const pill = "aria-pressed:font-semibold aria-pressed:ring-2 aria-pressed:ring-primary";
  const pressed = (yes: boolean) => current === undefined ? undefined : current === yes;
  return <>
    <Button type="button" variant="outline" className={pill} busy={busy} aria-pressed={pressed(true)} autoFocus={focusCurrent && current === true}
      onClick={() => onAnswer(true)}><Yes aria-hidden className={cn(fixed ? "text-tone-emerald" : "text-primary")} />{fixed ? copy.fixedYes : copy.yes}</Button>
    <Button type="button" variant="outline" className={pill} busy={busy} aria-pressed={pressed(false)} autoFocus={focusCurrent && current === false}
      onClick={() => onAnswer(false)}><No aria-hidden className={cn(fixed ? "text-tone-red" : "text-primary")} />{fixed ? copy.fixedNo : copy.no}</Button>
  </>;
}
