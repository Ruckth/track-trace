import { ListChecks, MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { ASK_OTHER, ASK_UNSURE } from "../../../shared/customer-asks";
import { fill, useQuestionCopy, type QuestionCopy } from "./question-copy";

export type MessageAsk = {
  id: string; kind: "questions" | "yesno"; state: "draft" | "open" | "answered" | "withdrawn";
  title: string; questionCount: number; answeredAt?: number; reply?: { choice?: string; text?: string };
};

function replyText(reply: NonNullable<MessageAsk["reply"]>, copy: QuestionCopy) {
  if (reply.choice === "yes") return copy.yes;
  if (reply.choice === "no") return copy.no;
  if (reply.choice === ASK_UNSURE) return reply.text ? `${copy.unsure} · ${reply.text}` : copy.unsure;
  if (reply.choice === ASK_OTHER) return reply.text ?? copy.other;
  return reply.text;
}

/** An ask inside the conversation: one compact block, for both readers. */
export function AskMessage({ ask, onOpen }: { ask: MessageAsk; onOpen?: (askId: string) => void }) {
  const { audience } = useI18n();
  const copy = useQuestionCopy();
  if (ask.state === "withdrawn" && audience === "customer") return <p className="text-sm text-muted-foreground">{copy.withdrawnPost}</p>;
  const Icon = ask.kind === "yesno" ? MessageCircleQuestion : ListChecks;
  const state = ask.state === "answered" ? copy.answered : ask.state === "withdrawn" ? copy.withdrawn : copy.waiting;
  const count = ask.kind === "yesno" ? undefined
    : ask.questionCount === 1 ? copy.oneQuestion : fill(copy.manyQuestions, { n: ask.questionCount });
  const reply = ask.reply && replyText(ask.reply, copy);
  const action = ask.state === "answered" ? copy.view : copy.open;
  return <div data-ask-message className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-card px-2 py-1.5">
    <Icon aria-hidden className="size-5 shrink-0 text-primary" />
    <div className="min-w-0 flex-1 basis-40">
      <p className="text-sm font-medium [overflow-wrap:anywhere]">{ask.title}</p>
      <p className="text-xs text-muted-foreground">{[count, state].filter(Boolean).join(" · ")}
        {reply && <span className="font-semibold text-foreground"> · {reply}</span>}</p>
    </div>
    {onOpen && ask.state !== "withdrawn" && <Button type="button" size="sm" variant="outline"
      aria-label={`${action}: ${ask.title}`} onClick={() => onOpen(ask.id)}>{action}</Button>}
  </div>;
}
