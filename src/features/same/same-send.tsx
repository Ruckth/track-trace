/** One "for all": what to say, who gets it with the count before it goes, and what became of it. */
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { sameDrafts, useCloseSheet } from "@/features/tickets/use-close-sheet";
import { MAX_REPLY_LENGTH } from "../../../shared/reply-text";
import { addDays, bangkokDay, isoDay, plannable, PLANNED_DAYS_AHEAD, PLANNED_REASON_LENGTH, readIsoDay, shortDay } from "../../../shared/planned-day";
import { useSameActions, type SharedTicket, type SharedView } from "./adapters/convex";
import { useSameCopy } from "./same-copy";

export type ForAll = "reply" | "day" | "fixed";
type Copy = ReturnType<typeof useSameCopy>;

/** Why a Ticket cannot get this at all, as far as the screen knows. */
function barred(kind: ForAll, ticket: SharedTicket, copy: Copy) {
  if (ticket.archived) return copy.archived;
  if (ticket.status === "done") return copy.resolved;
  if (kind === "reply" && !ticket.hasCustomer) return copy.noOwn;
  if (kind === "fixed" && ticket.declined) return copy.declined;
  if (kind === "fixed" && ticket.needsPrice) return copy.price;
}

/** What will go: customers and messages, before anybody presses. LINE counts each message once per person. */
function reach(kind: ForAll, picked: SharedTicket[]) {
  const chats = new Map<string, { count: number; people: number; known: boolean; botId?: string; left?: number }>();
  for (const { line } of picked) {
    if (!line) continue;
    const chat = chats.get(line.chatId) ?? { count: 0, people: line.people ?? 1, known: line.people !== undefined, botId: line.botId, left: line.left };
    chats.set(line.chatId, { ...chat, count: chat.count + 1 });
  }
  const bots = new Map<string, { need: number; left: number }>();
  let line = 0, known = true;
  for (const chat of chats.values()) {
    // Five fit in one push.
    const messages = Math.ceil(chat.count / 5) * chat.people;
    line += messages;
    known &&= chat.known;
    if (chat.botId) bots.set(chat.botId, { need: (bots.get(chat.botId)?.need ?? 0) + messages, left: chat.left! });
  }
  const left = [...bots.values()];
  return {
    customers: new Set(picked.flatMap(ticket => ticket.customerKey ?? [])).size,
    unnamed: picked.filter(ticket => !ticket.hasCustomer).length,
    app: kind === "reply" ? picked.filter(ticket => ticket.hasCustomer).length : 0,
    line, known,
    left: left.length ? left.reduce((sum, bot) => sum + bot.left, 0) : undefined,
    short: left.some(bot => bot.need > bot.left),
  };
}

export function SameCompose({ view, kind, onClose }: { view: SharedView; kind: ForAll; onClose: () => void }) {
  const copy = useSameCopy(), { language } = useI18n();
  const [{ body = "", date = "", why = "" }, setDraft] = useState(() => sameDrafts.get(view.id) ?? {});
  const type = (part: { body?: string; date?: string; why?: string }) => {
    const next = { ...sameDrafts.get(view.id), ...part };
    sameDrafts.set(view.id, next);
    setDraft(next);
  };
  // Ticked by hand. A Restricted Ticket starts unticked.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const { send } = useSameActions();
  const sheet = useCloseSheet();
  // The same press sent again, after a lost answer, is the same send.
  const requestId = useRef(crypto.randomUUID());
  const now = Date.now(), today = bangkokDay(now), day = readIsoDay(date);
  const picked = view.tickets.filter(ticket => !barred(kind, ticket, copy) && (ticks[ticket.id] ?? !ticket.restricted));
  const count = reach(kind, picked);
  const ready = picked.length > 0 && (kind === "reply" ? body.trim() !== "" : kind === "fixed" || day !== undefined && plannable(day, now));
  const counted = [...(count.customers ? [copy.customers(count.customers)] : []), copy.tickets(picked.length), ...(count.unnamed ? [copy.noCustomer(count.unnamed)] : [])].join(" · ");
  const messages = copy.messages(count.app, count.line);

  async function press() {
    if (!ready || busy) return;
    setError("");
    let what: Parameters<typeof send>[0]["what"];
    if (kind === "reply") what = { kind, body };
    else if (kind === "day") what = { kind, day: day!, ...(why.trim() ? { reason: why } : {}) };
    else {
      const answer = await sheet.ask({
        ticketId: picked[0].id, reference: copy.tickets(picked.length), hasCustomer: true,
        unanswered: picked.reduce((sum, ticket) => sum + (ticket.questions ?? 0), 0), left: picked.reduce((sum, ticket) => sum + (ticket.stepsLeft ?? 0), 0),
        many: { key: view.id, readers: [counted, messages].filter(Boolean).join(" · ") },
        // Nobody outside reads any of them: only the version is asked.
        versionOnly: !picked.some(ticket => ticket.hasCustomer || ticket.line),
      });
      if (!answer) return;
      what = { kind, ...(answer.closing ? { closing: answer.closing } : {}), ...(answer.fixedIn ? { fixedIn: answer.fixedIn } : {}) };
    }
    setBusy(true);
    const args: Parameters<typeof send>[0] = {
      sharedId: view.id, what, requestId: requestId.current, ...(view.send ? { after: view.send.id } : {}),
      tickets: picked.map(ticket => ({ id: ticket.id, ...(ticket.restricted ? { restricted: true } : {}) })),
    };
    // Only what goes now: words for another kind are still to be sent.
    const unsent = { ...sameDrafts.get(view.id), ...(kind === "reply" ? { body: "" } : kind === "day" ? { date: "", why: "" } : {}) };
    try {
      await send(args);
      sameDrafts.set(view.id, unsent);
      sheet.resolved(view.id);
      onClose();
    } catch (failure) { setError(copy.say(failure)); setBusy(false); }
  }

  // The sheet stays outside the form: React hands the submit of its own form on through the portal, which would ask again.
  return <><Section as="form" className="space-y-2.5" aria-label={copy[kind]} onSubmit={event => { event.preventDefault(); void press(); }}>
    <h3 className="text-sm font-semibold">{copy[kind]}</h3>
    {kind === "reply" && <Field label={copy.words}>
      <Textarea autoFocus value={body} maxLength={MAX_REPLY_LENGTH} rows={3} onChange={event => type({ body: event.target.value })} />
    </Field>}
    {kind === "day" && <>
      <Field label={copy.readyDay} className="max-w-48">
        <Input autoFocus type="date" min={isoDay(today)} max={isoDay(addDays(today, PLANNED_DAYS_AHEAD))} value={date} onChange={event => type({ date: event.target.value })} />
      </Field>
      <Field label={copy.why}><Input value={why} maxLength={PLANNED_REASON_LENGTH} onChange={event => type({ why: event.target.value })} /></Field>
    </>}
    <fieldset>
      <legend className="text-control font-medium">{copy.goesTo}</legend>
      {view.tickets.map(ticket => {
        const why = barred(kind, ticket, copy);
        const notes = [why, ticket.restricted && copy.restricted, !why && kind === "fixed" && ticket.questions && copy.question,
          kind === "day" && ticket.plannedFor !== undefined && shortDay(ticket.plannedFor, language)].filter(Boolean).join(" · ");
        return <Choice key={ticket.id} disabled={!!why} detail={notes || undefined} checked={picked.includes(ticket)}
          onChange={event => setTicks(current => ({ ...current, [ticket.id]: event.target.checked }))}>
          <span className="tabular-nums text-muted-foreground">{ticket.ref}</span> {ticket.customer ?? copy.noOwn}
        </Choice>;
      })}
    </fieldset>
    {picked.length ? <p role="status" className="text-sm">{counted}{messages && <span className="block text-muted-foreground">
      {messages}{!count.known && ` (${copy.atLeast})`}{count.line > 0 && count.left !== undefined && ` · ${copy.left(count.left)}`}</span>}
    </p> : <p role="status" className="text-sm text-muted-foreground">{copy.none}</p>}
    {count.short && <Notice tone="warning">{copy.short}</Notice>}
    {error && <Notice>{error}</Notice>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="ghost" onClick={onClose}>{copy.cancel}</Button>
      <Button type="submit" disabled={!ready || busy}>{kind === "fixed" ? copy.next : copy.send}</Button>
    </div>
  </Section>{sheet.sheet}</>;
}

/** The last "for all": the time to take it back, then each Ticket that did not get it, with why. */
export function SameSent({ view }: { view: SharedView }) {
  const copy = useSameCopy(), { language } = useI18n();
  const { undo, retry } = useSameActions();
  const [error, setError] = useState("");
  const send = view.send!;
  const [now, setNow] = useState(Date.now);
  const waiting = send.state === "waiting";
  // Nothing is written when a line gets stuck, so the page looks at the time itself.
  const stuck = (item: typeof send.items[number]) => item.stuck || (item.stuckAt ?? Infinity) <= now;
  const sending = send.items.some(item => item.state === "waiting" && !stuck(item));
  const ticks = waiting || (send.state === "going" && sending);
  useEffect(() => {
    if (!ticks) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [ticks]);
  const what = send.what.kind === "reply" ? send.what.body : send.what.kind === "day" ? shortDay(send.what.day, language) : send.what.closing?.changed;
  const run = (action: () => Promise<unknown>) => { setError(""); void action().catch(failure => setError(copy.say(failure))); };
  const done = send.items.filter(item => item.state === "sent").length;

  return <Section className="space-y-1.5">
    <p className="text-sm [overflow-wrap:anywhere]"><span className="font-semibold">{copy[send.what.kind]}</span>{what && ` · ${what}`}
      {send.by && <span className="text-muted-foreground"> {copy.by(send.by)}</span>}</p>
    <div role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      {waiting ? <><span>{copy.goesIn(Math.max(0, Math.min(10, Math.ceil((send.sendAt - now) / 1000))))}</span>
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => undo({ sendId: send.id }))}>{copy.undo}</Button></>
        : send.state === "undone" ? copy.undone : sending ? copy.sending : copy.sent(done, send.items.length)}
    </div>
    {send.state === "going" && <ul className="space-y-1 empty:hidden">
      {send.items.filter(item => item.state === "refused" || stuck(item) || item.missed).map(item => {
        const ticket = view.tickets.find(row => row.id === item.ticketId);
        return <li key={item.ticketId} className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="tabular-nums">{ticket?.ref}</span>
          <span className="text-destructive">{item.missed ? copy.lineMissed[item.missed] : stuck(item) ? copy.waits : copy.why_[item.why!] ?? copy.failed}</span>
          {!item.missed && item.why !== "SAME_MOVED" && <Button type="button" size="sm" variant="outline" aria-label={`${copy.again} · ${ticket?.ref ?? ""}`}
            onClick={() => run(() => retry({ sendId: send.id, ticketId: item.ticketId }))}>{copy.again}</Button>}
        </li>;
      })}
    </ul>}
    {error && <Notice>{error}</Notice>}
  </Section>;
}
