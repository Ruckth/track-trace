import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import type { ProjectSummary } from "@/lib/types";
import { useAnswerCopy } from "./answer-copy";
import { AnswerQuestion } from "./answer-question";
import { ReadyAnswers } from "./ready-answers";

/** The ready answers of a Project, from its menu, also where no LINE bot serves it. */
export function ReadyAnswersDialog({ project, close }: { project: ProjectSummary; close: () => void }) {
  const copy = useAnswerCopy();
  const [asked, setAsked] = useState<string>();
  return <Dialog open onOpenChange={close} title={copy.title} mobileFullScreen>
    <ReadyAnswers untitled project={project} ask={setAsked} />
    {asked && <AnswerQuestion key={asked} id={asked} close={() => setAsked(undefined)} />}
  </Dialog>;
}
