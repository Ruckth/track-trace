import type { ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { AgainMark } from "@/components/again-mark";
import { SameMark } from "@/features/same/same-mark";
import { statusMeta } from "@/components/ticket-status";
import { customerReplied, TicketCustomerReply } from "@/components/ticket-customer-reply";
import { useTicketDue } from "@/components/ticket-due";
import { TicketCounts, TicketUpdated } from "@/components/ticket-facts";
import { TicketPurgeEligibility } from "@/components/ticket-purge-eligibility";
import { TicketRow } from "@/components/ticket-row";
import { TicketRowAction, type MoveTicket, type RestoreTicket } from "@/components/ticket-row-action";
import { TicketStepFacts } from "@/components/ticket-step-facts";
import { TicketTagList } from "@/components/ticket-tags";
import { TicketUrgency } from "@/components/ticket-urgency";
import { useI18n } from "@/lib/i18n";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { formatTicketNumber } from "../../shared/ticket-numbers";

export type OpenTicket = (id: Id<"tickets">, section?: "media") => void;

/** A Ticket in the staff queue, the archive and the phone table, with its next step beside it. */
export function StaffTicketRow({ item, onSelect, onMove, onRestore, selected, busy, step }: {
  item: TicketSummary;
  onSelect: OpenTicket;
  onMove: MoveTicket;
  onRestore: RestoreTicket;
  selected?: boolean;
  busy?: boolean;
  /** What to do next, where that is not the next status. */
  step?: ReactNode;
}) {
  const { t } = useI18n();
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  const archived = item.lifecycle === "archived";
  const due = useTicketDue(item);
  return <TicketRow as="article" id={item._id} status={item.status} statusLabel={archived ? t("archive") : t(statusMeta(item.status).labelKey)}
    // The heading of the Archive names it for every row, and "Customer replied" says more than "Waiting".
    statusHidden={archived || (item.status === "waiting" && customerReplied(item))}
    title={item.title} label={`${t("viewTicket", { ticket: reference })} · ${item.title}`} reference={reference}
    // The customer comes first on a line that is cut off at its end, so a row is no higher for it.
    excerpt={item.customer ? <><span data-ticket-customer className="text-foreground">{item.customer.name}</span>{item.excerpt && ` · ${item.excerpt}`}</> : item.excerpt}
    trailing={item.urgencyScore !== undefined && <TicketUrgency score={item.urgencyScore} />}
    facts={<>{archived && <TicketPurgeEligibility archivedAt={item.archivedAt} blocked={"purgeBlocked" in item && item.purgeBlocked === true} />}<TicketCounts item={item} /></>}
    chips={(due || item.cameBack || item.same || item.steps?.total || customerReplied(item) || item.tags?.length) ? <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
      <AgainMark times={item.cameBack} /><SameMark same={item.same} />{due}<TicketStepFacts item={item} /><TicketCustomerReply item={item} /><TicketTagList tags={item.tags ?? []} />
    </span> : undefined}
    // The date it is kept until says when it was archived.
    time={!archived && <TicketUpdated item={item} />}
    action={step ?? <TicketRowAction item={item} busy={busy} onMove={onMove} onRestore={onRestore} />}
    selected={selected} onSelect={onSelect} />;
}
