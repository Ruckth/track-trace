import { useState } from "react";
import { MessageSquarePlus } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { useReadyActions } from "./adapters/ready";
import { answerProblem, useAnswerCopy } from "./answer-copy";
import { AnswerEditor, type AnswerDraft } from "./answer-editor";

/** Under a guide: its title becomes the question and its steps the steps. Staff check it before it is saved. */
export function AnswerFromPage({ projectId, reference, pageId }: { projectId: Id<"projects">; reference: string; pageId: Id<"ticketPages"> }) {
  const copy = useAnswerCopy();
  const { fromPage } = useReadyActions();
  const [draft, setDraft] = useState<AnswerDraft>();
  const [busy, setBusy] = useState(false);
  return <>
    <Button type="button" size="sm" variant="outline" busy={busy} onClick={() => {
      setBusy(true);
      void fromPage({ ticket: reference, pageId })
        .then(words => setDraft({ ...words, pageId }), error => toast.error(answerProblem(copy, error)))
        .finally(() => setBusy(false));
    }}><MessageSquarePlus aria-hidden />{busy ? copy.reading : copy.fromPage}</Button>
    {draft && <AnswerEditor projectId={projectId} initial={draft} close={() => setDraft(undefined)} />}
  </>;
}
