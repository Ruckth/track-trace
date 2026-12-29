import { Component, useState, type ReactNode } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import type { ProjectSummary } from "@/lib/types";
import { useAnswerCopy } from "./answer-copy";
import { AnswerQuestion } from "./answer-question";
import { ReadyAnswers } from "./ready-answers";

/** A list that cannot be read says so in its window. The screen behind it stays. */
class Contained extends Component<{ children: ReactNode; said: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Notice>{this.props.said}</Notice> : this.props.children; }
}

/** The ready answers of a Project, from its menu, also where no LINE bot serves it. */
export function ReadyAnswersDialog({ project, close }: { project: ProjectSummary; close: () => void }) {
  const copy = useAnswerCopy();
  const [asked, setAsked] = useState<string>();
  return <Dialog open onOpenChange={close} title={copy.title} mobileFullScreen>
    <Contained said={copy.failedChange}>
      <ReadyAnswers untitled project={project} ask={setAsked} />
      {asked && <AnswerQuestion key={asked} id={asked} close={() => setAsked(undefined)} />}
    </Contained>
  </Dialog>;
}
