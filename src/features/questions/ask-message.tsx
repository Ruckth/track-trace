import { ChevronRight, ListChecks, MessageCircleQuestion } from "lucide-react";
import { stretchedTarget } from "@/components/ticket-row";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ASK_OTHER, ASK_UNSURE } from "../../../shared/customer-asks";
import { fill, useQuestionCopy, type QuestionCopy } from "./question-copy";
import { inOneLanguage } from "../../../shared/price-ask";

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

function stateText(ask: MessageAsk, copy: QuestionCopy) {
  const count = ask.kind === "yesno" ? undefined : ask.questionCount === 1 ? copy.oneQuestion : fill(copy.manyQuestions, { n: ask.questionCount });
  return [count, ask.state === "answered" ? copy.answered : ask.state === "withdrawn" ? copy.withdrawn : copy.waiting].filter(Boolean).join(" · ");
}

/** How many questions, and whether they are answered. */
export function AskState({ ask }: { ask: MessageAsk }) {
  return <p className="text-xs text-muted-foreground">{stateText(ask, useQuestionCopy())}</p>;
}

/** An ask inside the conversation: one line, for both readers. A customer opens it from anywhere on the line. */
export function AskMessage({ ask, onOpen }: { ask: MessageAsk; onOpen?: (askId: string) => void }) {
  const { audience, language } = useI18n();
  const copy = useQuestionCopy(), title = inOneLanguage(ask.title, language);
  if (ask.state === "withdrawn" && audience === "customer") return <p className="text-sm text-muted-foreground">{copy.withdrawnPost}</p>;
  const Icon = ask.kind === "yesno" ? MessageCircleQuestion : ListChecks;
  const reply = ask.reply && replyText(ask.reply, copy);
  const canOpen = onOpen && ask.state !== "withdrawn";
  return <div data-ask-message className={cn("relative flex min-w-0 items-start gap-2 text-sm", canOpen && "min-h-control items-center rounded-lg hover:bg-muted")}>
    <Icon aria-hidden className={cn("size-4 shrink-0 text-primary", !canOpen && "mt-0.5")} />
    <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
      {canOpen ? <button type="button" className={cn("font-medium", stretchedTarget)} aria-label={`${ask.state === "answered" ? copy.view : copy.open}: ${title}`}
        onClick={() => onOpen(ask.id)}>{title}</button> : <span className="font-medium">{title}</span>}
      <span className="text-xs text-muted-foreground"> · <span className="inline-block">{stateText(ask, copy)}</span></span>
      {reply && <span className="font-semibold"> · {reply}</span>}
    </p>
    {canOpen && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
  </div>;
}
