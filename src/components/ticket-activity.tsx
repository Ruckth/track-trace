import { Disclosure } from "@/components/ui/disclosure";
import { useState } from "react";
import { statusMeta } from "@/components/ticket-status";
import type { TicketEvent, TicketTag } from "@/lib/types";
import { useCopy, useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import { dayName } from "../../shared/planned-day";

const actionKeys = { tags_changed: "actionTagsChanged", created: "actionCreated", media_attached: "actionMediaAttached", edited: "actionEdited", edit_undone: "actionEditUndone", urgency_changed: "actionUrgencyChanged", urgency_undone: "actionUrgencyUndone", planned_changed: "actionPlannedChanged", planned_undone: "actionPlannedUndone", status_changed: "actionStatusChanged", status_undone: "actionStatusUndone", restored: "actionRestored", annotation_changed: "actionAnnotationChanged", purge_claimed: "actionPurgeClaimed" } as const;

function SnapshotText({ value }: { value: string }) {
  const copy = useCopy(ticketHistoryCopy);
  const [expanded, setExpanded] = useState(false);
  const characters = Array.from(value);
  const excerptLength = 280;
  const long = characters.length > excerptLength;
  return <>
    <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {long && !expanded ? `${characters.slice(0, excerptLength).join("")}…` : value || copy.emptyValue}
    </div>
    {long && <button type="button" aria-expanded={expanded} className="min-h-control underline underline-offset-2" onClick={() => setExpanded(!expanded)}>
      {expanded ? copy.showLess : copy.showFull}
    </button>}
  </>;
}

/** `label` replaces the name of the action, for readers who need other words. */
export function TicketActivityEntry({ event, label, tags, tagsLoading }: { event: TicketEvent; label?: string; tags?: TicketTag[]; tagsLoading: boolean }) {
  const { t, language } = useI18n();
  const copy = useCopy(ticketHistoryCopy);
  const tagNames = (ids: string[] = []) => ids.map(id => tags?.find(tag => tag._id === id)?.name ?? "?").join(", ") || t("noTicketTags");
  const { before, after } = event;
  // Two statuses can read the same to a customer; then nothing changed for them.
  const statuses = before && after && [before, after].map(value => t(statusMeta(value.status).labelKey));
  const textChanges = before && after && (event.action === "edited" || event.action === "edit_undone")
    ? (["title", "description"] as const).filter(field => before[field] !== after[field]) : [];
  const day = (value?: number) => value === undefined ? copy.noDay : dayName(value, language);
  const values = [
    statuses && statuses[0] !== statuses[1] && `${statuses[0]} → ${statuses[1]}`,
    before && after && before.urgencyScore !== after.urgencyScore && `${copy.urgency} ${before.urgencyScore ?? copy.unscored} → ${after.urgencyScore ?? copy.unscored}`,
    before && after && before.plannedFor !== after.plannedFor && `${copy.readyDay} ${day(before.plannedFor)} → ${day(after.plannedFor)}`,
    event.reason,
    event.customers && `${copy.customer} ${event.customers.before ?? copy.noDay} → ${event.customers.after ?? copy.noDay}`,
    event.action === "tags_changed" && (tagsLoading || tags) && `${copy.tags} ${tagsLoading ? t("syncing") : `${tagNames(before?.tagIds)} → ${tagNames(after?.tagIds)}`}`,
  ].filter(Boolean);
  // The old and the new value say by themselves what somebody did.
  const plain = !label && values.length > 0 && ["status_changed", "urgency_changed", "planned_changed", "tags_changed", "customer_changed"].includes(event.action);
  return <>
    <span className="font-medium text-foreground">
      {[!plain && (label ?? (event.action === "archived" || event.action === "can_work" || event.action === "cannot_work"
        || event.action === "customer_changed" || event.action === "customer_undone" ? copy[event.action] : t(actionKeys[event.action as keyof typeof actionKeys]))), ...values].filter(Boolean).join(" · ")}
    </span>
    {before && after && textChanges.length > 0 && <Disclosure title={copy.textChanges}>
      {textChanges.map(field => <div key={field} className="space-y-1 border-l pl-3">
        <h4 className="font-medium">{copy[field]}</h4>
        <dl className="space-y-2 text-sm">
          <div><dt className="font-medium">{copy.before}</dt><dd><SnapshotText value={before[field] ?? ""} /></dd></div>
          <div><dt className="font-medium">{copy.after}</dt><dd><SnapshotText value={after[field] ?? ""} /></dd></div>
        </dl>
      </div>)}
    </Disclosure>}
  </>;
}
