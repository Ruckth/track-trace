import { TicketRow } from "@/components/ticket-row";
import { Chip } from "@/components/ui/chip";
import { activityLabel } from "@/lib/activity-time";
import { useI18n } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import { useId } from "react";
import { Check, Images, MapPin, MessageCircleQuestion } from "lucide-react";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { answerWords, useQuestionCopy } from "@/features/questions/question-copy";
import { localizeAnswerSummary } from "../../../shared/customer-asks";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { customerTicketState, expectsPlainAnswer } from "../../../shared/ticket-state";

/** The mark that goes with each state in words, so colour and text never disagree. */
export function customerStateMark(state: ReturnType<typeof customerTicketState>, status: TicketSummary["status"]) {
  return state === "your_turn" ? "waiting" as const : state === "fixed" ? "done" as const
    : state === "sent" || status === "new" ? "new" as const : status === "acknowledged" ? "acknowledged" as const : "in_progress" as const;
}
export const customerStateKeys = {
  sent: "customerStateSent", working: "customerStateWorking", your_turn: "customerStateYourTurn", fixed: "customerStateFixed",
} as const;

/**
 * One customer Ticket in the private feed: title, one line of the latest
 * message, its state in words, then who owes the next step and when it last moved.
 */
export function CustomerTicketRow({ item, selected, unread, unreadShown = true, stateShown = false, onSelect }: {
  item: TicketSummary;
  /** Why it is unread, in words. */
  unread?: string;
  /** Off where the heading says the same: the dot stays. */
  unreadShown?: boolean;
  /** The heading above already names the state. */
  stateShown?: boolean;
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
  // The customer's own last message already starts with "You".
  const youReplied = waiting && !needsReply && !item.openAsks?.length && reply?.role !== "customer" && reply?.answeredCustomerRequest;
  const unreadId = `${excerptId}-unread`;
  const description = [unread ? unreadId : "", excerpt ? excerptId : "", needsReply || youReplied ? replyStateId : "", activityId].filter(Boolean).join(" ");

  return <TicketRow id={item._id} status={customerStateMark(state, item.status)} statusLabel={status} statusHidden={stateShown} title={item.title} reference={label}
    label={[t("viewTicket", { ticket: label }), item.title, status].join(", ")} describedBy={description} excerpt={excerpt} excerptId={excerptId}
    trailing={needsReply ? <Chip id={replyStateId} tone="violet" icon={MessageCircleQuestion} className="shrink-0 bg-tone-violet text-card">
      {t(reply?.awaitingCustomer ? "feedNeedsReply" : "feedWaitingUpdate")}
    </Chip> : youReplied && <Chip id={replyStateId} tone="emerald" icon={Check} className="shrink-0">{t("customerQueueYouReplied")}</Chip>}
    facts={<>
      {unread && <span id={unreadId} data-unread className="inline-flex items-center gap-1 font-semibold text-primary">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" /><span className={cn(!unreadShown && "sr-only")}>{unread}</span>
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
