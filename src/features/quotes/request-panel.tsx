import { Check, Minus } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { useTicketOperations } from "@/features/tickets/use-ticket-operations";
import { focusIsFree } from "@/lib/focus";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { cn } from "@/lib/utils";
import { baht } from "../../../shared/page-templates/client/sums";
import { bangkokDay, dayName } from "../../../shared/planned-day";
import { PRICE_LIMITS, startNeeds, wholeNumber } from "../../../shared/request";
import { CLOSING_LIMIT, type Closing } from "../../../shared/ticket-closing";
import { useIsOwner, useQuote, useQuoteActions, type QuoteView } from "./adapters/quotes";
import { quoteStaffCopy } from "./staff-copy";
import { useQuoteStep } from "./use-quote-step";

type Open = "price" | "change" | "goOn" | "close" | null;
/** The workspace's resolve, which every other way to resolve goes through too. False: the Ticket stays open. */
type Resolve = (words: Closing) => Promise<boolean>;

/** The four marks of a Request and the next step on it. */
export function RequestPanel({ ticket, onResolve }: { ticket: Ticket; onResolve: Resolve }) {
  const view = useQuote(ticket._id, bangkokDay(useMinute()));
  if (!view) return null;
  return <Marks ticket={ticket} view={view} onResolve={onResolve} />;
}

function Mark({ done, label, children }: { done: boolean; label: string; children: ReactNode }) {
  const Icon = done ? Check : Minus;
  return <li className="flex items-start gap-2 py-1">
    <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", done ? "text-primary" : "text-muted-foreground")} />
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="font-medium">{label}</span> <span className="text-muted-foreground">{children}</span></span>
  </li>;
}

function Marks({ ticket, view, onResolve }: { ticket: Ticket; view: QuoteView; onResolve: Resolve }) {
  const { t, language } = useI18n();
  const copy = useCopy(quoteStaffCopy);
  const owner = useIsOwner();
  const actions = useQuoteActions();
  const operations = useTicketOperations();
  const { step, busy, error } = useQuoteStep(ticket);
  const [open, setOpen] = useState<Open>(null);
  const [line, setLine] = useState("");
  const [failed, setFailed] = useState("");
  // Closing and planning go through no `step`, so they guard against a second press themselves.
  const running = useRef(false);
  const [writing, setWriting] = useState(false);
  const { quote, names, person, asked, asksAtOnce, offeredDay: day } = view;
  const price = quote?.price;
  const done = ticket.status === "done";
  const needs = startNeeds({ kind: ticket.kind, quote });
  const started = ticket.status === "in_progress" || (done && !ticket.declined);
  // Work that began without the yes says so, also when the Ticket became a Request afterwards.
  const early = started && !quote?.yes;
  const target = { id: ticket._id, expectedVersion: ticket.version };
  // A form, or a button that did its work, leaves the panel. The keyboard stays with the next step.
  const steps = useRef<HTMLDivElement>(null), used = useRef(false);
  useEffect(() => {
    // An open sheet takes the focus itself when what had it goes away.
    if (!used.current || open || !focusIsFree(steps.current?.closest("[role=dialog]") ?? null)) return;
    const next = steps.current?.querySelector("button");
    if (next) { used.current = false; next.focus({ preventScroll: true }); }
  }, [open, ticket.version, asked]);
  const show = (next: Open, value = "") => { setLine(value); setFailed(""); setOpen(next); };

  /** The form closes once the change is made; one that was not made keeps its words. */
  async function write(call: () => Promise<unknown>) {
    if (running.current) return;
    running.current = true;
    setWriting(true);
    setFailed("");
    try { if (await call() !== false) setOpen(null); }
    catch (failure) { setFailed(localizeError(failure, t)); }
    // No \`finally\`: the React Compiler skips a component that has one.
    running.current = false;
    setWriting(false);
  }
  async function sendLine(event: FormEvent) {
    event.preventDefault();
    const words = line.trim();
    if (!words) return;
    if (open === "change" && await step(copy.changeSent, () => actions.change({ ...target, line: words }))) setOpen(null);
    else if (open === "goOn" && await step(copy.goOnSaved, () => actions.goOn({ ...target, reason: words }))) setOpen(null);
    else if (open === "close") await write(() => onResolve({ problem: ticket.title.replace(/\s+/g, " ").slice(0, CLOSING_LIMIT), changed: words }));
  }

  const lineLabel = open === "change" ? copy.changeLine : open === "goOn" ? copy.goOnReason : copy.closingLine;
  const lineAction = open === "change" ? copy.change : open === "goOn" ? copy.goOn : copy.close;

  return <Section as="section" aria-label={copy.request} className="text-sm">
    <div ref={steps} className="space-y-2" onClickCapture={() => { used.current = true; }}>
    <ol>
      <Mark done={!!price} label={copy.price}>
        {price ? <>{copy.priceLine(price.baht ? baht(price.baht * 100) : copy.free, price.days)}{names.writer && ` · ${copy.by(names.writer)}`}<span className="block text-foreground">{price.gets}</span></> : copy.notWritten}
      </Mark>
      <Mark done={!!quote?.ok} label={copy.ownerOk}>
        {quote?.ok ? names.approver ?? copy.given : quote?.change ? <>{copy.changeAsked(quote.change.line)}{names.changer && ` · ${names.changer}`}</> : price ? copy.waiting : ""}
      </Mark>
      <Mark done={!!quote?.yes} label={copy.yes}>
        {quote?.yes ? person ?? copy.saidYes : quote?.no ? quote.no.reason ? copy.saidNoBecause(quote.no.reason) : copy.saidNo : quote?.ok ? asked ? copy.asked : copy.notAsked : ""}
      </Mark>
      <Mark done={started && !early} label={copy.start}>
        {early ? copy.startedEarly : started ? copy.started : copy.notStarted}
      </Mark>
    </ol>
    {quote?.without && <p>{copy.goingOn(names.skipper ?? "", quote.without.reason)}</p>}
    {!done && open === "price" && <PriceForm ticket={ticket} price={price} owner={owner} asksAtOnce={asksAtOnce} onClose={() => setOpen(null)} />}
    {!done && (open === "change" || open === "goOn" || open === "close") && <form className="space-y-2" onSubmit={sendLine}>
      <Field label={lineLabel}><Input autoFocus value={line} maxLength={open === "close" ? CLOSING_LIMIT : PRICE_LIMITS.line} onChange={event => setLine(event.target.value)} /></Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => setOpen(null)}>{t("cancel")}</Button>
        <Button busy={busy || writing} disabled={!line.trim()}>{lineAction}</Button>
      </div>
    </form>}
    {!done && !open && <div className="flex flex-wrap items-center gap-2">
      {!price && <Button type="button" size="sm" onClick={() => show("price")}>{copy.write}</Button>}
      {owner && price && !quote?.ok && !quote?.without && <>
        <Button type="button" size="sm" busy={busy} onClick={() => void step(copy.okDone, () => actions.ok(target))}>{asksAtOnce ? copy.okAsk : copy.ok}</Button>
        {!quote?.change && <Button type="button" size="sm" variant="outline" onClick={() => show("change")}>{copy.change}</Button>}
      </>}
      {quote?.ok && !quote.yes && !quote.no && !quote.without && !asked && (person
        ? <Button type="button" size="sm" busy={busy} onClick={() => void step(copy.askSent, () => actions.send(target))}>{copy.ask}</Button>
        : <span className="text-muted-foreground">{copy.noPerson}</span>)}
      {day !== undefined && <Button type="button" size="sm" variant="outline" busy={writing} onClick={() => void write(() => operations.planned(ticket, day))}>{copy.planDay(dayName(day, language))}</Button>}
      {quote?.no && <Button type="button" size="sm" variant="outline" onClick={() => show("close", quote.no?.reason?.replace(/\s+/g, " ").slice(0, CLOSING_LIMIT) || copy.notGoing)}>{copy.close}</Button>}
      {price && <Button type="button" size="sm" variant={quote?.no || quote?.change ? "default" : "ghost"} onClick={() => show("price")}>{copy.newPrice}</Button>}
      {owner && needs && <Button type="button" size="sm" variant="text" onClick={() => show("goOn")}>{copy.goOn}</Button>}
    </div>}
    {(error || failed) && <p role="alert" className="text-destructive">{error || failed}</p>}
    </div>
  </Section>;
}

function PriceForm({ ticket, price, owner, asksAtOnce, onClose }: { ticket: Ticket; price: NonNullable<QuoteView["quote"]>["price"]; owner: boolean; asksAtOnce: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const copy = useCopy(quoteStaffCopy);
  const { write } = useQuoteActions();
  const { step, busy, error } = useQuoteStep(ticket);
  const [amount, setAmount] = useState(price ? String(price.baht) : "");
  const [days, setDays] = useState(price ? String(price.days) : "");
  const [gets, setGets] = useState(price?.gets ?? "");
  const bahtValue = wholeNumber(amount), dayValue = wholeNumber(days);
  // Why Save is off, one thing at a time.
  const missing = bahtValue === undefined || bahtValue > PRICE_LIMITS.baht ? copy.needBaht
    : !dayValue || dayValue > PRICE_LIMITS.days ? copy.needDays : !gets.trim() ? copy.needGets : "";
  const why = useId();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (missing) return;
    // An Owner who writes it has said OK with it.
    if (await step(copy.saved, () => write({ id: ticket._id, expectedVersion: ticket.version, baht: bahtValue!, days: dayValue!, gets: gets.trim(), ...(owner && { ok: true }) }))) onClose();
  }

  return <form className="space-y-2" aria-label={copy.price} onSubmit={save}>
    <div className="grid grid-cols-2 gap-2">
      <Field label={copy.baht} hint={copy.bahtHint}><Input autoFocus inputMode="numeric" value={amount} onChange={event => setAmount(event.target.value)} /></Field>
      <Field label={copy.days}><Input inputMode="numeric" value={days} onChange={event => setDays(event.target.value)} /></Field>
    </div>
    <Field label={copy.gets}><Input value={gets} maxLength={PRICE_LIMITS.line} onChange={event => setGets(event.target.value)} /></Field>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {missing && <p id={why} className="text-muted-foreground">{missing}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="ghost" onClick={onClose}>{t("cancel")}</Button>
      <Button busy={busy} disabled={!!missing} aria-describedby={missing ? why : undefined}>{owner && asksAtOnce ? copy.saveAndAsk : copy.save}</Button>
    </div>
  </form>;
}
