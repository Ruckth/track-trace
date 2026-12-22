import { TicketRow } from "@/components/ticket-row";
import { Chip } from "@/components/ui/chip";
import { useI18n, type Language } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import { useId } from "react";
import { Check, Images, MapPin, MessageCircleQuestion } from "lucide-react";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { answerWords, useQuestionCopy } from "@/features/questions/question-copy";
import { localizeAnswerSummary } from "../../../shared/customer-asks";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { customerTicketState, expectsPlainAnswer } from "../../../shared/ticket-state";

const DAY = 86_400_000;
/** The mark that goes with each state in words, so colour and text never disagree. */
export function customerStateMark(state: ReturnType<typeof customerTicketState>, status: TicketSummary["status"]) {
  return state === "your_turn" ? "waiting" as const : state === "fixed" ? "done" as const
    : state === "sent" || status === "new" ? "new" as const : status === "acknowledged" ? "acknowledged" as const : "in_progress" as const;
}
export const customerStateKeys = {
  sent: "customerStateSent", working: "customerStateWorking", your_turn: "customerStateYourTurn", fixed: "customerStateFixed",
} as const;
const formatters: Partial<Record<string, Intl.DateTimeFormat>> = {};
function format(language: Language, kind: "time" | "day" | "year", timestamp: number) {
  const options: Intl.DateTimeFormatOptions = kind === "time" ? { hour: "2-digit", minute: "2-digit" }
    : kind === "day" ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" };
  return (formatters[`${language}-${kind}`] ??= new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-US", options)).format(timestamp);
}

/** Today shows the time, yesterday a word, this year the day, older the full date. */
function activityLabel(language: Language, timestamp: number, yesterday: string) {
  const now = Date.now();
  const day = (value: number) => { const date = new Date(value); date.setHours(0, 0, 0, 0); return date.getTime(); };
  const days = Math.round((day(now) - day(timestamp)) / DAY);
  if (days <= 0) return format(language, "time", timestamp);
  if (days === 1) return yesterday;
  return format(language, new Date(timestamp).getFullYear() === new Date(now).getFullYear() ? "day" : "year", timestamp);
}

/**
 * One customer Ticket in the private feed: title, one line of the latest
 * message, its state in words, then who owes the next step and when it last moved.
 */
export function CustomerTicketRow({ item, selected, unread, onSelect }: {
  item: TicketSummary;
  /** Why it is unread, in words. */
  unread?: string;
  selected: boolean;
  onSelect: (id: Id<"tickets">) => void;
}) {
  const { t, language, formatDate } = useI18n();
  const copy = useQuestionCopy();
  const excerptId = useId();
  const replyStateId = `${excerptId}-reply-state`;
  const activityId = `${excerptId}-activity`;
  const label = formatTicketNumber(item.ticketNumber, item.projectKey);
  const state = customerTicketState(item);
  const status = t(customerStateKeys[state]);
  const waiting = item.status === "waiting";
  const reply = item.latestReply;
  const excerpt = reply ? t("feedLatestReply", {
    name: t(reply.role === "staff" ? "threadTeam" : "threadYou"),
    reply: (reply.fromAnswers ? localizeAnswerSummary(reply.excerpt, answerWords(copy)) : reply.excerpt) || t(reply.hasLink ? "feedLinkReply" : "feedAttachmentReply"),
  }) : item.excerpt;
  const updatedAt = Math.max(item.updatedAt, reply?.at ?? 0);
  const activity = t("updatedOn", { date: formatDate(updatedAt) });
  const needsReply = expectsPlainAnswer(item);
  const youReplied = waiting && !needsReply && !item.openAsks?.length && (reply?.answeredCustomerRequest || reply?.role === "customer");
  const unreadId = `${excerptId}-unread`;
  const description = [unread ? unreadId : "", excerpt ? excerptId : "", needsReply || youReplied ? replyStateId : "", activityId].filter(Boolean).join(" ");

  return <TicketRow id={item._id} status={customerStateMark(state, item.status)} statusLabel={status} title={item.title} reference={label}
    label={[t("viewTicket", { ticket: label }), item.title, status].join(", ")} describedBy={description} excerpt={excerpt} excerptId={excerptId}
    trailing={needsReply ? <Chip id={replyStateId} tone="violet" icon={MessageCircleQuestion} className="shrink-0 bg-tone-violet text-card">
      {t(reply?.awaitingCustomer ? "feedNeedsReply" : "feedWaitingUpdate")}
    </Chip> : youReplied && <Chip id={replyStateId} tone="emerald" icon={Check} className="shrink-0">{t("customerQueueYouReplied")}</Chip>}
    facts={<>
      {unread && <span id={unreadId} data-unread className="inline-flex items-center gap-1 font-semibold text-primary">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />{unread}
      </span>}
      {item.openedByStaff && <span>{t("threadTeam")}</span>}
      {item.mediaCount > 0 && <span className="inline-flex items-center gap-1 tabular-nums">
        <Images className="size-3.5 shrink-0" aria-hidden /><span aria-hidden>{item.mediaCount}</span><span className="sr-only">{t("detailMedia", { count: item.mediaCount })}</span>
      </span>}
      {item.annotationCount > 0 && <span className="inline-flex items-center gap-1 tabular-nums">
        <MapPin className="size-3.5 shrink-0" aria-hidden /><span aria-hidden>{item.annotationCount}</span><span className="sr-only">{t("noteListCount", { count: item.annotationCount })}</span>
      </span>}
    </>}
    time={<time data-ticket-activity className="whitespace-nowrap tabular-nums" dateTime={new Date(updatedAt).toISOString()}>
        <span id={activityId} className="sr-only">{activity}</span>
        <span aria-hidden>{activityLabel(language, updatedAt, t("customerQueueYesterday"))}</span>
      </time>}
    selected={selected} onSelect={onSelect} />;
}
