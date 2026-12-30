import { lazy, Suspense, useMemo } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { AnnotationActivityEntry } from "@/components/annotation-activity";
import { TicketActivityEntry } from "@/components/ticket-activity";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { useColleagueCopy } from "@/features/questions/colleague-copy";
import { useCopy, useI18n } from "@/lib/i18n";
import { clockOptions } from "@/lib/language";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import type { Ticket } from "@/lib/types";
import { useTicketActivity, useTicketTags } from "./adapter";
import { useAgreements } from "./adapters/agreements";
import { agreementCopy } from "./agreement-copy";
import { firstOfEach, lineAuthor, OurTeam } from "./line-writer";
import { AgreedPoints } from "./ticket-agreement";

/** Problem or Request and the price steps: staff only, and their words load when there is such a line. */
const QuoteActivity = lazy(() => import("@/features/quotes/quote-activity").then(module => ({ default: module.QuoteActivity })));

export function TicketHistory({ id, staff, agreed, origin, sentBy, createdAt }: { id: Id<"tickets">; staff: boolean; agreed?: boolean; origin: Ticket["origin"]; sentBy?: string; createdAt: number }) {
  const { t, language, formatDate } = useI18n();
  const copy = useCopy(ticketHistoryCopy), words = useCopy(agreementCopy), colleagues = useColleagueCopy();
  // Older agreements stay here when a newer one replaces them.
  const agreements = useAgreements(id, staff && !!agreed);
  const { ticketActivity, annotationActivity, mediaEnabled } = useTicketActivity(id);
  const includeTags = staff && ticketActivity.results.some(event => event.action === "tags_changed");
  const tags = useTicketTags(includeTags);
  const { day, time, full } = useMemo(() => {
    const locale = language === "th" ? "th-TH-u-ca-buddhist" : "en-US";
    return {
      day: new Intl.DateTimeFormat(locale, { dateStyle: "long" }),
      time: new Intl.DateTimeFormat(locale, clockOptions(language)),
      full: new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short" }),
    };
  }, [language]);
  if (ticketActivity.status === "LoadingFirstPage" || (mediaEnabled && annotationActivity.status === "LoadingFirstPage")) {
    return <Loading />;
  }

  const ticketEventsById = new Map(ticketActivity.results.map(event => [event._id, event]));
  const paired = new Set(annotationActivity.results.flatMap(event => {
    const generic = event.ticketEventId && ticketEventsById.get(event.ticketEventId);
    return generic && generic.action === "annotation_changed" && generic.ticketId === event.ticketId
      && generic.createdAt === event.createdAt ? [generic._id] : [];
  }));
  const events = [
    ...ticketActivity.results.filter(event => !paired.has(event._id)).map(event => ({ kind: "ticket" as const, event })),
    ...annotationActivity.results.map(event => ({ kind: "annotation" as const, event })),
    ...(agreements?.rows ?? []).map(row => ({ kind: "agreement" as const, event: { ...row, createdAt: row.at } })),
  ].sort((a, b) => b.event.createdAt - a.event.createdAt || b.event._creationTime - a.event._creationTime || a.event._id.localeCompare(b.event._id));

  const offersTeam = firstOfEach(events.map(entry => entry.event));

  const customerWords: Partial<Record<string, string>> = staff ? {} : { created: origin === "customer" ? sentBy !== undefined ? colleagues.sentBy(sentBy) : copy.sentByYou : copy.openedByTeam, edited: copy.textChanged, planned_undone: "" };

  return <div className="space-y-2">
    {/* Until the older events are loaded, nothing below says when the Ticket was made. */}
    {!ticketActivity.results.some(event => event.action === "created") && <p className="text-xs text-muted-foreground">{t("createdAt", { date: formatDate(createdAt) })}</p>}
    {events.length ? <ol className="divide-y">
      {events.map((entry, index) => {
        const timestamp = entry.event.createdAt;
        const date = day.format(timestamp);
        return <li key={entry.event._id} tabIndex={-1} className="break-words py-1.5 text-sm focus-visible:rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
          {(index === 0 || day.format(events[index - 1].event.createdAt) !== date) &&
            <h3 className="mb-1 font-semibold">{date}</h3>}
          <time dateTime={new Date(timestamp).toISOString()} title={full.format(timestamp)} className="float-end ms-3 text-xs leading-5 tabular-nums text-muted-foreground">
            <span className="sr-only">{full.format(timestamp)}</span>
            <span aria-hidden="true">{time.format(timestamp)}</span>
          </time>
          {entry.kind === "agreement" ? <>
            <span className="mr-2 text-xs text-muted-foreground">{lineAuthor(copy.team, copy.customer, { lineName: entry.event.by, lineTeam: entry.event.lineTeam })}</span>
            {offersTeam.has(entry.event._id) && <OurTeam person={entry.event.linePerson!} name={entry.event.by} />}
            <span>{words.written}{entry.event.replaced ? ` · ${words.replaced}` : ""}{entry.event.takenBackAt ? ` · ${words.gone}` : ""}</span>
            <AgreedPoints points={entry.event.points} />
          </> : <>
          {staff && <span className="mr-2 text-xs text-muted-foreground">
            {entry.kind === "ticket" && entry.event.lineName !== undefined
              ? lineAuthor(copy.team, copy[entry.event.actorRole ?? "unknown"], { lineName: entry.event.lineName, lineTeam: entry.event.lineTeam })
              : copy[entry.event.actorRole ?? "unknown"]}
            {entry.kind === "ticket" && entry.event.keyName ? ` · ${copy.key} ${entry.event.keyName}` : ""}</span>}
          {entry.kind === "ticket" && offersTeam.has(entry.event._id) && <OurTeam person={entry.event.linePerson!} name={entry.event.lineName ?? ""} />}
          {entry.kind === "ticket"
            ? /^(kind|quote)_/.test(entry.event.action) ? <Suspense><QuoteActivity event={entry.event} /></Suspense>
            : <TicketActivityEntry event={entry.event} label={customerWords[entry.event.action]} tags={tags} tagsLoading={includeTags && tags === undefined} />
            : <AnnotationActivityEntry event={entry.event} />}
          </>}
        </li>;
      })}
    </ol> : <p>{t("detailNoHistory")}</p>}
    <div className="flex flex-wrap gap-2">
      {(ticketActivity.status === "CanLoadMore" || ticketActivity.status === "LoadingMore") &&
        <Button variant="outline" busy={ticketActivity.isLoading} onClick={() => ticketActivity.loadMore(30)}>
          {ticketActivity.isLoading ? t("syncing") : t("olderTicketEvents")}
        </Button>}
      {mediaEnabled && (annotationActivity.status === "CanLoadMore" || annotationActivity.status === "LoadingMore") &&
        <Button variant="outline" busy={annotationActivity.isLoading} onClick={() => annotationActivity.loadMore(30)}>
          {annotationActivity.isLoading ? t("syncing") : copy.olderNotes}
        </Button>}
    </div>
  </div>;
}
