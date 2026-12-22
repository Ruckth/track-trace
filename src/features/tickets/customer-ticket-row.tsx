import { TicketRow } from "@/components/ticket-row";
import { statusMeta } from "@/components/ticket-status";
import { Chip } from "@/components/ui/chip";
import { useI18n, type Language } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import { useId } from "react";
import { Check, Images, MapPin, MessageCircleQuestion } from "lucide-react";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { formatTicketNumber } from "../../../shared/ticket-numbers";

const DAY = 86_400_000;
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
 * message, the written status, then who owes the next step and when it last moved.
 */
export function CustomerTicketRow({ item, selected, onSelect }: {
  item: TicketSummary;
  selected: boolean;
  onSelect: (id: Id<"tickets">) => void;
}) {
  const { t, language, formatDate } = useI18n();
  const excerptId = useId();
  const replyStateId = `${excerptId}-reply-state`;
  const activityId = `${excerptId}-activity`;
  const label = formatTicketNumber(item.ticketNumber, item.projectKey);
  const status = item.status === "waiting" ? t("customerQueueWaiting") : t(statusMeta(item.status).labelKey);
  const waiting = item.status === "waiting";
  const reply = item.latestReply;
  const excerpt = reply ? t("feedLatestReply", {
    name: t(reply.role === "staff" ? "threadTeam" : "threadYou"),
    reply: reply.excerpt || t(reply.hasLink ? "feedLinkReply" : "feedAttachmentReply"),
  }) : item.excerpt;
  const updatedAt = Math.max(item.updatedAt, reply?.at ?? 0);
  const activity = t("updatedOn", { date: formatDate(updatedAt) });
  const needsReply = waiting && (reply?.awaitingCustomer === true || !reply?.answeredCustomerRequest);
  const youReplied = waiting && !needsReply && (reply?.answeredCustomerRequest || reply?.role === "customer");
  const description = [excerpt ? excerptId : "", needsReply || youReplied ? replyStateId : "", activityId].filter(Boolean).join(" ");

  return <TicketRow id={item._id} status={item.status} statusLabel={status} title={item.title} reference={label}
    label={[t("viewTicket", { ticket: label }), item.title, status].join(", ")} describedBy={description} excerpt={excerpt} excerptId={excerptId}
    trailing={needsReply ? <Chip id={replyStateId} tone="violet" icon={MessageCircleQuestion} className="shrink-0 bg-tone-violet text-card">
      {t(reply?.awaitingCustomer ? "feedNeedsReply" : "feedWaitingUpdate")}
    </Chip> : youReplied && <Chip id={replyStateId} tone="emerald" icon={Check} className="shrink-0">{t("customerQueueYouReplied")}</Chip>}
    facts={<>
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
