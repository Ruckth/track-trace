import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog } from "@/components/ui/alert-dialog";

type Question = { title: string; description: string; confirmLabel: string };

/**
 * Asks before something is lost and waits for the answer, for code that cannot
 * render its own AlertDialog, such as a navigation blocker. Render `prompt`
 * beside the form that asks, not inside it, so Escape stays with the question.
 */
export function useConfirm() {
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const pending = useRef<{ answer: Promise<boolean>; resolve: (yes: boolean) => void } | null>(null);
  const settle = useCallback((yes: boolean) => {
    pending.current?.resolve(yes);
    pending.current = null;
    setOpen(false);
  }, []);
  // Leaving the screen without an answer keeps the work.
  useEffect(() => () => { pending.current?.resolve(false); pending.current = null; }, []);
  const ask = useCallback((next: Question) => {
    // A second request while the question is open waits for the same answer.
    if (pending.current) return pending.current.answer;
    let resolve: (yes: boolean) => void = () => {};
    const answer = new Promise<boolean>(done => { resolve = done; });
    pending.current = { answer, resolve };
    setQuestion(next);
    setOpen(true);
    return answer;
  }, []);
  const prompt = question && <AlertDialog open={open} onOpenChange={next => { if (!next) settle(false); }}
    {...question} keepOpen onConfirm={() => settle(true)} />;
  return { ask, prompt };
}
