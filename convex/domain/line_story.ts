/**
 * What happened, written from saved facts only: the week of a chat and the story of
 * one issue. No staff note or message is read, and nothing is made up.
 */
import { declinedClose } from "../../shared/request";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { LinePeriod } from "../../shared/line-choice";
import { lineStatus, lineTexts, type LineLocale } from "../../shared/line-messages";
import { addDays, bangkokDay, dayName, shortDay } from "../../shared/planned-day";
import { ticketAsks } from "./ask_hooks";
import { lastClose } from "./closings";
import { asksAboutPrice, issueOf } from "./line_compose";
import { chatMaySee } from "./line_news";

const HOUR = 3_600_000;

/** Every issue of this chat that it may hear about, newest first. */
export async function chatTickets(ctx: MutationCtx, chat: Doc<"lineChats">) {
  const links = await ctx.db.query("lineAiTicketLinks").withIndex("by_chat_ticket", q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt)).order("desc").take(200);
  const found: { ticket: Doc<"tickets">; link: Doc<"lineAiTicketLinks"> }[] = [];
  for (const link of links) {
    const ticket = await ctx.db.get(link.ticketId);
    if (chatMaySee(chat, link, ticket)) found.push({ ticket, link });
  }
  return found;
}

/** The day in words, and whether it has passed. */
export const dayOf = (ticket: Doc<"tickets">, locale: LineLocale) => ticket.plannedFor === undefined ? {}
  : { day: dayName(ticket.plannedFor, locale), passed: ticket.plannedFor < bangkokDay(Date.now()) };

/** "14–20 Dec", "28 Dec – 3 Jan". */
function span(from: number, to: number, locale: LineLocale) {
  const [first, last] = [shortDay(from, locale), shortDay(to, locale)];
  const [date, ...month] = first.split(" ");
  return last.endsWith(` ${month.join(" ")}`) ? `${date}–${last}` : `${first} – ${last}`;
}

/** The first day of a period and the day after its last, in Bangkok. A week is Monday to Sunday. */
function bounds(period: LinePeriod) {
  const today = bangkokDay(Date.now());
  if (period === "today") return { start: today, end: addDays(today, 1) };
  if (period === "this_month") {
    const at = new Date(today + 7 * HOUR), days = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
    const start = addDays(today, 1 - at.getUTCDate());
    return { start, end: addDays(start, days) };
  }
  const monday = addDays(today, -((new Date(today + 7 * HOUR).getUTCDay() + 6) % 7));
  const start = addDays(monday, period === "last_week" ? -7 : 0);
  return { start, end: addDays(start, 7) };
}

/**
 * Fixed: closed in the period and still closed. The other two headings say how
 * things stand now, for what existed by the end of it.
 */
export async function periodOfChat(ctx: MutationCtx, chat: Doc<"lineChats">, locale: LineLocale, period: LinePeriod) {
  const { start, end } = bounds(period);
  const fixed: { ticket: Doc<"tickets">; at: number; line?: string }[] = [], working: Doc<"tickets">[] = [], waiting: Doc<"tickets">[] = [];
  for (const { ticket } of await chatTickets(ctx, chat)) {
    // Closed after the customer's no: neither fixed nor open.
    if (declinedClose(ticket)) continue;
    if (ticket.status === "done") {
      // One that has not changed since the period began was not closed in it.
      const close = ticket.updatedAt >= start ? await lastClose(ctx, ticket._id) : undefined;
      if (close && close.at >= start && close.at < end) fixed.push({ ticket, at: close.at, line: close.lines?.changed });
    } else if (ticket._creationTime < end) {
      const status = lineStatus(ticket.status);
      if (status === "working") working.push(ticket);
      else if (status === "waiting") waiting.push(ticket);
    }
  }
  fixed.sort((a, b) => b.at - a.at);
  return { days: period === "today" ? shortDay(start, locale) : span(start, addDays(end, -1), locale), fixed, working, waiting };
}

/** Dated facts about one issue, oldest first. A change that was taken back is not one. */
export async function storyOf(ctx: QueryCtx | MutationCtx, ticket: Doc<"tickets">, locale: LineLocale) {
  const texts = lineTexts[locale];
  const events = (await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(100)).reverse();
  const closings = await ctx.db.query("ticketClosings").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(50);
  const undone = new Set(events.flatMap(event => event.action.endsWith("_undone") && event.sourceEventId ? [event.sourceEventId] : []));
  const facts: { at: number; lines: string[] }[] = [{ at: ticket._creationTime, lines: [texts.sent] }];
  const say = (at: number, ...lines: string[]) => facts.push({ at, lines });
  let started = false;
  for (const event of events) {
    const { before, after, createdAt: at } = event;
    if (!before || !after || undone.has(event._id) || event.action.endsWith("_undone")) continue;
    if (event.action === "planned_changed") {
      if (after.plannedFor === undefined) say(at, texts.noDayNow);
      else {
        const day = dayName(after.plannedFor, locale);
        if (before.plannedFor === undefined) say(at, texts.plannedFor(day));
        else say(at, texts.newDay(day), ...(event.reason ? [texts.why(event.reason)] : []));
      }
    } else if (before.status !== after.status) {
      if (after.status === "done") {
        const lines = closings.find(row => row.eventId === event._id);
        // A Request closed after a no says the reason, and claims no fix.
        if (declinedClose(ticket)) say(at, texts.notGoing, ...(lines?.changed ? [lines.changed] : []));
        else say(at, texts.done, ...(["problem", "changed", "todo"] as const).flatMap(key => lines?.[key] ? [`${texts[key]}: ${lines[key]}`] : []));
      } else if (before.status === "done") say(at, texts.openedAgain);
      else if (!started && lineStatus(after.status) === "working") { say(at, texts.started); started = true; }
    }
  }
  for (const ask of await ticketAsks(ctx, ticket._id)) {
    // Nobody is told what a withdrawn question said.
    if (ask.sentAt === undefined || ask.state === "withdrawn" || ask.state === "draft") continue;
    // The words of a question about a price stay in the app.
    say(ask.sentAt, await asksAboutPrice(ctx, ask) ? texts.askedSomething : texts.asked(ask.title));
    if (ask.state === "answered" && ask.answeredAt !== undefined) say(ask.answeredAt, texts.answered);
  }
  return { issue: issueOf(ticket), facts: facts.sort((a, b) => a.at - b.at).map(({ at, lines }) => ({ day: shortDay(bangkokDay(at), locale), lines })) };
}
