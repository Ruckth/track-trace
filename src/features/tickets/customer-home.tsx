import { CircleCheck, Plus, SearchX } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { NoProjects } from "@/components/project-controls";
import { TicketList } from "@/components/ticket-row";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { useUnread } from "@/features/questions/adapters/customer-asks";
import { answerState, forgetConfirmed, type AnswerGiven } from "@/features/questions/answers-given";
import { useAnswersGiven, useQuickAnswers } from "@/features/questions/fix-check";
import { GivenAnswer, NotFixedNote } from "@/features/questions/given-answer";
import { fill, useQuestionCopy } from "@/features/questions/question-copy";
import { NeededBy } from "@/features/questions/needed-by-chip";
import { TurnRow, YesNoButtons, type TurnKind } from "@/features/questions/turn-row";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { isTicketSearchWithinLimits, type TicketSummary } from "../../../shared/ticket-contracts";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { customerTicketState } from "../../../shared/ticket-state";
import { useCustomerTickets, useCustomerTicketSearch } from "./adapter";
import { ClosingLines } from "./closing-lines-lazy";
import { useOpenEarly } from "./adapters/open-early";
import { addMatches, homeSections, loadedMatches, openAsksInOrder, reasonFor, showSearch, unreadReasons, withAnswers } from "./customer-queue";
import { CustomerTicketRow } from "./customer-ticket-row";
import { TicketSearchInput } from "./ticket-search-input";

// Under the list, or only while it is empty, so neither holds up the first screen.
const CustomerArchiveList = lazy(() => import("./customer-archive").then(module => ({ default: module.CustomerArchiveList })));
const HowItWorks = lazy(() => import("./how-it-works").then(module => ({ default: module.HowItWorks })));

export type HomeActions = {
  onSelect: (id: Id<"tickets">) => void;
  onOpenAsk: (ticketId: Id<"tickets">, askId: string) => void;
  onReply: (id: Id<"tickets">) => void;
};

/** What is still open: Your turn, Sent and We're on it. Fixed issues wait folded below. A query searches them all. */
export function CustomerHome({ project, email, onNewTicket, selectedId, ticketOpen, query, onQuery, onVisibleIds, reminder, ...actions }: HomeActions & {
  project: ProjectSummary | null | undefined; email?: string | null;
  /** Left out while a draft waits: its strip continues it. */
  onNewTicket?: () => void;
  selectedId: Id<"tickets"> | null; ticketOpen: boolean;
  query: string; onQuery: (query: string) => void;
  onVisibleIds: (ids: Id<"tickets">[] | undefined) => void;
  /** Account upkeep. It never comes before what waits for the customer. */
  reminder?: ReactNode;
}) {
  const { t } = useI18n();
  const copy = useQuestionCopy();
  const waiting = useCustomerTickets(project?._id, "waiting");
  const active = useCustomerTickets(project?._id, "active");
  const done = useCustomerTickets(project?._id, "done");
  const unreadItems = useUnread(project?._id);
  const unread = useMemo(() => unreadReasons(unreadItems ?? []), [unreadItems]);

  const given = useAnswersGiven();
  const live = useMemo(() => [...waiting.results, ...active.results, ...done.results], [waiting.results, active.results, done.results]);
  const sections = useMemo(() => homeSections(withAnswers(live, given, project?._id)), [live, given, project?._id]);
  const [fixedOpen, setFixedOpen] = useState(false);
  const moreFixed = done.status === "CanLoadMore" || done.status === "LoadingMore";
  useEffect(() => { if (selectedId) forgetConfirmed(selectedId); }, [selectedId]);
  const loaded = [waiting, active, done].every(page => page.status !== "LoadingFirstPage" && !page.scanning);

  const text = query.trim();
  const searching = text.length > 0;
  const invalidSearch = !isTicketSearchWithinLimits(text);
  const [settledText, setSettledText] = useState(text);
  useEffect(() => {
    if (text === settledText) return;
    const timer = window.setTimeout(() => setSettledText(text), 150);
    return () => window.clearTimeout(timer);
  }, [text, settledText]);
  const search = useCustomerTicketSearch(project?._id, text === settledText && !invalidSearch ? text : "");

  const pending = searching ? !invalidSearch && search === undefined : !loaded;
  // What is loaded already answers most searches before the server does.
  const near = !searching || invalidSearch ? [] : loadedMatches(Object.values(homeSections(live)).flat(), text);
  const found = searching && !invalidSearch && search ? addMatches(near, search.matches) : near;
  const open = [...sections.yourTurn, ...sections.sent, ...sections.working];
  // A fixed issue still belongs to the list while its fold is closed.
  const visibleKey = pending ? undefined : (searching ? found : [...open, ...sections.fixed]).map(row => row._id).join(" ");
  const openEarly = useOpenEarly(searching ? found : fixedOpen ? [...open, ...sections.fixed] : open, loaded && ![waiting, active, done].some(page => page.fromBefore));
  useEffect(() => {
    onVisibleIds(visibleKey === undefined ? undefined : visibleKey.split(" ").filter(Boolean) as Id<"tickets">[]);
  }, [visibleKey, onVisibleIds]);

  if (project === null) return <div className="space-y-4">{reminder}<NoProjects
    account={email ? <p className="break-all text-sm">{t("accountSignedInAs", { username: email })}</p> : undefined} /></div>;

  /** Under a heading that names the state, the rows need not repeat it. */
  const rows = (items: TicketSummary[], heading?: "sent" | "working" | "fixed") => <TicketList>{items.map(row => {
    const reason = reasonFor(row, unread);
    return <li key={row._id}>
      <CustomerTicketRow item={row} selected={row._id === selectedId} unread={reason && copy[reason]} stateShown={heading === customerTicketState(row)}
        onSelect={actions.onSelect} />
    </li>;
  })}</TicketList>;
  const total = open.length + sections.fixed.length;
  const headingClass = "flex scroll-mt-20 items-center gap-2 px-1 pb-1.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring";
  // The first section on screen is where the skip link lands.
  const first = sections.yourTurn.length ? "yourTurn" : sections.sent.length ? "sent" : "working";
  const headingId = (section: typeof first) => section === first && !searching ? "customer-results-heading" : `customer-${section}-heading`;

  return <section className={cn("min-w-0 space-y-4", ticketOpen && "hidden lg:block")} aria-label={t("yourTickets")}
    onPointerOver={event => openEarly((event.target as Element).closest<HTMLElement>("[data-ticket-row]")?.dataset.ticketRow)}>
    {showSearch(total, query) && <TicketSearchInput className="min-w-0 space-y-1 text-sm font-medium text-foreground"
      value={query} onChange={onQuery} onClear={() => onQuery("")} label={t("customerQueueSearch")} />}
    {!searching && loaded && total > 0 && !sections.yourTurn.length && reminder}
    {searching ? <div>
      <h2 id="customer-results-heading" tabIndex={-1} className={headingClass}>{copy.results}</h2>
      {!invalidSearch && <p role="status" className="px-1 pb-1.5 text-xs text-muted-foreground">
        {pending ? t("syncingTickets") : t(search?.hasMore ? "searchLoaded" : "searchMatches", { count: found.length })}
      </p>}
      {invalidSearch ? <Notice>{t("searchLimit")}</Notice>
        : found.length ? rows(found)
        : pending ? <Loading aria-hidden rows={3} />
        : <EmptyState icon={SearchX} title={t("customerQueueSearchEmpty")} />}
    </div>
    : !loaded ? <div><h2 id="customer-results-heading" tabIndex={-1} className="sr-only">{t("syncingTickets")}</h2><Loading rows={3} /></div>
    : !total ? <div className="space-y-4">
      <h2 id="customer-results-heading" tabIndex={-1} className="sr-only">{t("yourTickets")}</h2>
      <EmptyState page heading={3} title={t("myTicketsEmpty")} hint={t("myTicketsEmptyHint")}
        action={<>
          <Suspense fallback={<div className="h-[3.75rem]" />}><HowItWorks /></Suspense>
          {onNewTicket && <Button onClick={onNewTicket}><Plus aria-hidden />{t("newTicket")}</Button>}
        </>} />
      {reminder}
    </div> : <>
      {sections.yourTurn.length > 0 && <YourTurn rows={sections.yourTurn} live={live} headingId={headingId("yourTurn")} headingClass={headingClass}
        selectedId={selectedId} unread={unread} {...actions} />}
      {(["sent", "working"] as const).map(section => sections[section].length > 0 && <div key={section} data-home-section={section}>
        <h2 id={headingId(section)} tabIndex={-1} className={headingClass}>{t(section === "sent" ? "customerStateSent" : "customerStateWorking")}</h2>
        {rows(sections[section], section)}
      </div>)}
      {/* Older issues of both groups arrive together. */}
      {(active.status === "CanLoadMore" || active.status === "LoadingMore") && <Button variant="outline"
        busy={active.status === "LoadingMore"} onClick={() => active.loadMore(20)}>{t("loadOlder")}</Button>}
      {!open.length && <EmptyState icon={CircleCheck} heading={2} headingId="customer-results-heading" title={t("customerNothingOpen")} />}
      {sections.fixed.length > 0 && <div data-home-section="fixed">
        <Disclosure icon={<CircleCheck aria-hidden />} title={`${t("customerStateFixed")} (${sections.fixed.length}${moreFixed ? "+" : ""})`}
          open={fixedOpen} onOpenChange={setFixedOpen} className="border-t px-1 pt-1">
          {fixedOpen && <>
            {rows(sections.fixed, "fixed")}
            {moreFixed && <Button variant="outline" className="mt-2" busy={done.status === "LoadingMore"} onClick={() => done.loadMore(20)}>{t("loadOlder")}</Button>}
          </>}
        </Disclosure>
      </div>}
      {sections.yourTurn.length > 0 && reminder}
    </>}
    {!searching && loaded && <Suspense fallback={null}><CustomerArchiveList projectId={project?._id} /></Suspense>}
  </section>;
}

function YourTurn({ rows, live, headingId, headingClass, selectedId, unread, onSelect, onOpenAsk, onReply }: HomeActions & {
  rows: TicketSummary[];
  /** The issues as they are now. A row that was just answered shows how it was. */
  live: TicketSummary[]; headingId: string; headingClass: string; selectedId: Id<"tickets"> | null;
  unread: ReturnType<typeof unreadReasons>;
}) {
  const { t } = useI18n();
  const copy = useQuestionCopy();
  const quick = useQuickAnswers();
  const given = useAnswersGiven();
  const now = new Map(live.map(row => [row._id, row]));
  const turns = rows.filter(row => {
    const current = now.get(row._id);
    return current && customerTicketState(current) === "your_turn";
  });
  const waits = new Set(turns.map(row => row._id));

  return <div data-home-section="your-turn">
    <h2 id={headingId} tabIndex={-1} className={headingClass}>
      {t("customerStateYourTurn")}
      {turns.length > 0 && <span className="tabular-nums text-primary">{turns.length}</span>}
    </h2>
    <TicketList>{rows.map(row => {
      const asks = openAsksInOrder(row.openAsks);
      const ask = asks.at(0);
      const others = asks.length - 1;
      const kind: TurnKind = ask?.kind ?? (row.status === "done" ? "fixed" : "reply");
      const reply = row.latestReply;
      const reason = reasonFor(row, unread);
      const title = kind === "yesno" && ask ? ask.title
        : kind === "reply" ? (reply?.role === "staff" && reply.excerpt ? reply.excerpt : copy.sendUpdate) : row.title;
      const open = () => ask ? onOpenAsk(row._id, ask.id) : kind === "reply" ? onReply(row._id) : onSelect(row._id);
      const label = ask ? fill(copy.answerNamed, { x: title })
        : [t("viewTicket", { ticket: formatTicketNumber(row.ticketNumber, row.projectKey) }), row.title, ...(title === row.title ? [] : [title]), t("customerStateYourTurn")].join(", ");
      const current = now.get(row._id);
      const answers = given.filter(answer => answer.ticketId === row._id && answer.row && answerState(answer, current) !== "over");
      return <li key={row._id} className={cn(answers.length > 0 && waits.has(row._id) && "divide-y ")}>
        {answers.map(answer => <AnsweredTurn key={answer.key} answer={answer} row={row} current={current} selected={row._id === selectedId} quick={quick}
          onOpen={() => answer.ask ? onOpenAsk(row._id, answer.ask.id) : onSelect(row._id)} />)}
        {waits.has(row._id) && <TurnRow ticketId={row._id} kind={kind} example={ask?.example} questionCount={ask?.questionCount} title={title} label={label} selected={row._id === selectedId} onOpen={open}
          note={kind === "fixed" && <ClosingLines fallback={null} ticketId={row._id} brief />}
          meta={<>
            {kind === "fixed" ? <span className="font-semibold text-tone-emerald">{copy.isItFixed}</span>
              // Leaves room for the unread dot, which would otherwise drop to a line of its own.
              : kind !== "questions" && <span className="line-clamp-1 min-w-0 max-w-[calc(100%-1rem)]">{row.title}</span>}
            {ask?.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
            {others > 0 && <span className="font-semibold">{fill(copy.more, { n: others })}</span>}
            {/* A question hides the messages behind it, so a new one is named. The other rows say it themselves. */}
            {reason && (!ask || reason === "newReply") && <span data-unread className="inline-flex items-center gap-1 font-semibold text-primary">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" /><span className={cn(!ask && "sr-only")}>{copy[reason]}</span>
            </span>}
            {ask?.remindedAt !== undefined && <span className="font-semibold text-primary">{copy.reminder}</span>}
          </>}
          buttons={kind === "yesno" && ask ? <YesNoButtons busy={quick.busy(ask.id)} onAnswer={yes => void quick.yesNo(row, ask, yes, row)} />
            : kind === "fixed" && <YesNoButtons fixed busy={quick.busy(row._id)} onAnswer={yes => void quick.fixed(row, yes, row)} />} />}
      </li>;
    })}</TicketList>
  </div>;
}

/** An answer given from the list, in the place its question had. */
function AnsweredTurn({ answer, row, current, selected, quick, onOpen }: {
  answer: AnswerGiven; row: TicketSummary;
  /** The issue as it is now, once the list has it. */
  current: TicketSummary | undefined; selected: boolean; quick: ReturnType<typeof useQuickAnswers>; onOpen: () => void;
}) {
  const { t } = useI18n();
  const copy = useQuestionCopy();
  const { ask } = answer;
  const issue = current ?? { _id: row._id, version: answer.version, status: answer.status };
  const locked = answerState(answer, current) === "locked";
  return <div data-answered>
    <TurnRow ticketId={row._id} kind={ask ? "yesno" : "fixed"} example={ask?.example} title={ask?.title ?? row.title} selected={selected}
      label={ask?.title ?? [t("viewTicket", { ticket: formatTicketNumber(row.ticketNumber, row.projectKey) }), row.title].join(", ")} onOpen={onOpen}
      meta={ask ? <span className="line-clamp-1 min-w-0">{row.title}</span> : <span className="font-semibold text-tone-emerald">{copy.isItFixed}</span>}
      buttons={<GivenAnswer answer={answer} locked={locked} busy={quick.busy(answer.key)}
        onAnswer={yes => ask ? quick.yesNo(issue, ask, yes, answer.row) : quick.fixed(issue, yes, answer.row)} />} />
    {!ask && !answer.yes && !locked && <NotFixedNote answer={answer} />}
  </div>;
}
