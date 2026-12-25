import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog } from "@/components/ui/alert-dialog";

type Question = { title: string; description: string; confirmLabel: string; cancelLabel?: string; confirmVariant?: "destructive" | "default" };

/**
 * Asks before something is lost and waits for the answer, for code that cannot
 * render its own AlertDialog, such as a navigation blocker. Render `prompt`
 * beside the form that asks, not inside it, so Escape stays with the question.
 */
export function useConfirm() {
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const pending = useRef<((yes: boolean) => void) | null>(null);
  const settle = useCallback((yes: boolean) => {
    pending.current?.(yes);
    pending.current = null;
    setOpen(false);
  }, []);
  // Leaving the screen without an answer keeps the work.
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);
  // The newest request takes over and the one it replaces never continues. Answering both would
  // approve something nobody asked about, and would undo a Back pressed twice one step too far.
  const ask = useCallback((next: Question) => new Promise<boolean>(resolve => {
    pending.current = resolve;
    setQuestion(next);
    setOpen(true);
  }), []);
  const prompt = question && <AlertDialog open={open} onOpenChange={next => { if (!next) settle(false); }}
    {...question} keepOpen onConfirm={() => settle(true)} />;
  return { ask, prompt };
}
