/**
 * What the bot does by itself with what the AI understood of one message. The AI only picks a row of
 * this table; every fact is read again here, and whatever is unsure or cannot be done goes to a person.
 * Each call is part of one mutation, which also marks the message handled. See docs/line-bots.md.
 */
import { declinedClose } from "../../shared/request";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LineChoice, LineChoiceInput, LineChoiceIssue } from "../../shared/line-choice";
import { lineChoiceLimits } from "../../shared/line-choice";
import { agreedPoints } from "../../shared/agreement";
import { againMessage, agreedMessage, agreeMessage, heading, lineTexts, textMessage, statusWord } from "../../shared/line-messages";
import { addDays, bangkokDay, shortDay } from "../../shared/planned-day";
import { customerTicketState } from "../../shared/ticket-state";
import { customerActor } from "../authz";
import { agreementView, currentAgreement } from "./agreements";
import { confirmFixed } from "./asks";
import { lastClose } from "./closings";
import { issueOf, queueDelivery, statusEvent } from "./line_compose";
import { planFiles, sentWith } from "./line_files";
import { lineSession, teamSender } from "./line_people";
import { askedQuestions, askTeam } from "./line_ready";
import { sentAbout } from "./line_sent";
import { chatTickets } from "./line_story";
import { passToStaff, understood, type Passed } from "./line_suggestions";
import { maskTags } from "./line_ai_intake";
import {
  addFromLine, catchUp, chatOwner, hold, issueNamed, keepReply, mayAct, note, openChatIssue, openInChat, repliedIssue, saidEnough, whatHappened,
  whatIsOpen, whenIsItReady, type CannotOpen, type Said, type Talking,
} from "./line_talk";
import { openedMessage } from "./line_work";

type Intake = Doc<"lineAiIntakes">;
type Outcome = NonNullable<Intake["outcome"]>;
type Result = { did: Outcome["did"]; personId?: Id<"linePeople"> };
/** Why an answer the AI was sure of was not carried out. The words are staff copy. */
type Blocked = CannotOpen | "LINE_AI_ACT_PERSON";

const FIXED_DAYS = 90;
const DAY = 24 * 60 * 60_000;

/**
 * What the AI may know of the chat: the issues it may hear of, by number, title and state, and nothing
 * that names a person. Open ones first, then those fixed lately, each newest first.
 */
export async function choiceInput(ctx: MutationCtx, row: Intake, chat: Doc<"lineChats">): Promise<LineChoiceInput> {
  const tickets = (await chatTickets(ctx, chat)).map(({ ticket }) => ticket);
  const since = addDays(bangkokDay(Date.now()), -FIXED_DAYS);
  const listed = (ticket: Doc<"tickets">, state: Pick<LineChoiceIssue, "status" | "fixedDaysAgo">): LineChoiceIssue => {
    const { reference, title } = issueOf(ticket);
    return { ref: reference, title, ...state };
  };
  const fixedOne = async (ticket: Doc<"tickets">) => {
    // One that has not changed since then was not closed since then.
    const close = ticket.updatedAt >= since && !declinedClose(ticket) ? await lastClose(ctx, ticket._id) : undefined;
    return close && close.at >= since
      ? { at: close.at, issue: listed(ticket, { status: "fixed", fixedDaysAgo: Math.round((bangkokDay(Date.now()) - bangkokDay(close.at)) / DAY) }) }
      : undefined;
  };

  const issues = tickets.filter(ticket => ticket.status !== "done").slice(0, lineChoiceLimits.issues)
    .map(ticket => listed(ticket, { status: customerTicketState(ticket) === "your_turn" ? "your_turn" : "open" }));
  const fixed: NonNullable<Awaited<ReturnType<typeof fixedOne>>>[] = [];
  for (const ticket of tickets.filter(ticket => ticket.status === "done").sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (issues.length + fixed.length >= lineChoiceLimits.issues) break;
    const found = await fixedOne(ticket);
    if (found) fixed.push(found);
  }
  issues.push(...fixed.sort((a, b) => b.at - a.at).map(found => found.issue));

  let replyTo: string | null = null;
  const about = row.quoted === undefined ? undefined : await sentAbout(ctx, chat, row.quoted);
  if (about?.rows.length === 1 && about.seen.length === 1) {
    const ticket = about.seen[0], { reference } = issueOf(ticket);
    if (!issues.some(item => item.ref === reference)) {
      // Past the twenty. The one replied to matters more than the last of them.
      const issue = ticket.status !== "done" ? listed(ticket, { status: customerTicketState(ticket) === "your_turn" ? "your_turn" : "open" })
        : (await fixedOne(ticket))?.issue;
      if (issue) issues.splice(lineChoiceLimits.issues - 1, 1, issue);
    }
    // Named also when it is not listed, fixed too long ago: writing on another one is then unsure.
    replyTo = reference;
  }
  return { text: maskTags(row.text, row.tags), replyTo, issues, answers: await askedQuestions(ctx, chat.projectId, row.text), files: row.files.length };
}

async function say(ctx: MutationCtx, talking: Talking, row: Intake, said: Said) {
  await queueDelivery(ctx, talking, { ...said, answers: { replyToken: row.replyToken, receivedAt: row.createdAt }, spoken: true });
}

/** An operation run as the chat's Ticket owner, under the session of whoever wrote the message. */
async function writer(ctx: MutationCtx, chat: Doc<"lineChats">, owner: Doc<"customers">, row: Intake) {
  const { person, session } = await lineSession(ctx, chat, owner, row.senderDigest);
  return { person, session, as: { ...ctx, actor: customerActor(owner), session } };
}

async function openIssue(ctx: MutationCtx, talking: Talking, row: Intake, title: string): Promise<Result | Blocked> {
  const limited = await saidEnough(ctx, talking.chat);
  // The title is the AI's.
  const made = await openChatIssue(ctx, talking, {
    title, words: row.text, digest: row.senderDigest ?? "unknown", sent: sentWith(row),
  });
  if (typeof made === "string") return made;
  if (!limited) {
    await say(ctx, talking, row, { messages: [await openedMessage(ctx, talking, made.ticket, made.left)], ticketIds: [made.ticket._id] });
  }
  return { did: "opened", personId: made.personId };
}

/** The words go on the issue, or a fix is confirmed. Never closes, reopens or changes anything else. */
async function onIssue(
  ctx: MutationCtx, talking: Talking, row: Intake, intent: "add" | "works", reference: string,
): Promise<Result | Blocked | undefined> {
  const { chat, bot } = talking, texts = lineTexts[bot.locale];
  const ticket = (await issueNamed(ctx, talking, reference))?.ticket;
  const team = await teamSender(ctx, chat, row.senderDigest);
  // It changed since the AI was asked.
  if (!ticket || (!team && intent === "add" && ticket.status === "done")) return undefined;
  const owner = await chatOwner(ctx, chat);
  if (!owner) return "LINE_AI_ACT_NO_OWNER";
  if (!mayAct(owner, ticket)) return "LINE_AI_ACT_PERSON";
  const limited = await saidEnough(ctx, chat);
  if (team) {
    // The team's words never close, confirm or ask anything: they are added, or the status is said.
    if (ticket.status === "done") {
      if (!limited) await say(ctx, talking, row, note(ticket, statusWord(texts, ticket)));
      return { did: "answered" };
    }
  }
  // "It works" was said of the Ticket as it was when the AI was asked, as with a tap on an old button.
  if (!team && intent === "works" && ((await statusEvent(ctx, ticket._id))?._creationTime ?? 0) >= row.askedAt!) return "LINE_AI_ACT_PERSON";
  // Closed without asking: there is no fix to confirm.
  if (ticket.status === "done" && ticket.customerCheck === undefined) return "LINE_AI_ACT_PERSON";
  let did: Result["did"] = "added", text = texts.added, personId: Id<"linePeople">;
  if (ticket.status !== "done") {
    const added = await addFromLine(ctx, ticket._id, { chat, owner, digest: row.senderDigest, body: row.text, requestId: `line-ai:${row._id}` });
    personId = added.personId;
    if (await planFiles(ctx, talking, ticket._id, sentWith(row), added.by)) text = `${text} ${texts.fileLeftOut}`;
  } else {
    const { person, as } = await writer(ctx, chat, owner, row);
    personId = person._id;
    did = "confirmed";
    text = texts.thanks;
    if (ticket.customerCheck === "asked") await confirmFixed.handler(as, { ticketId: ticket._id, fixed: true, expectedVersion: ticket.version });
  }
  if (!limited) await say(ctx, talking, row, note(ticket, text));
  return { did, personId };
}

/**
 * A problem that was fixed seems to be back. The chat is asked whether it is the same, and nothing is opened
 * before a tap. The words wait for it.
 */
async function askSame(ctx: MutationCtx, talking: Talking, row: Intake, choice: LineChoice): Promise<Result | Blocked | undefined> {
  const { chat, bot } = talking, ticket = (await issueNamed(ctx, talking, choice.ref!))?.ticket;
  // It changed since the AI was asked.
  if (ticket?.status !== "done" || declinedClose(ticket)) return undefined;
  const close = await lastClose(ctx, ticket._id);
  if (!close || close.at < addDays(bangkokDay(Date.now()), -FIXED_DAYS)) return undefined;
  // A reply to that issue has the question of replies, and one question is enough.
  if (row.quoted !== undefined && repliedIssue(await sentAbout(ctx, chat, row.quoted), row.text)?._id === ticket._id) return undefined;
  const owner = await chatOwner(ctx, chat);
  if (!owner) return "LINE_AI_ACT_NO_OWNER";
  if (!mayAct(owner, ticket)) return "LINE_AI_ACT_PERSON";
  // Whether it is the same is the customer's to say, so the team's words go to a person.
  if (await teamSender(ctx, chat, row.senderDigest)) return "LINE_AI_ACT_PERSON";
  // What cannot be asked goes to a person.
  if (await saidEnough(ctx, chat)) return undefined;
  const { person } = await writer(ctx, chat, owner, row);
  const heldId = await hold(ctx, chat, {
    ticketId: ticket._id, closeEventId: (await statusEvent(ctx, ticket._id))?._id, messageId: row.messageId,
    words: row.text, digest: row.senderDigest ?? "unknown", again: true, intakeId: row._id, ...(choice.title ? { title: choice.title } : {}),
    ...(row.files.length ? { files: row.files } : {}), ...(row.turnedAway ? { turnedAway: row.turnedAway } : {}),
  });
  const message = againMessage(lineTexts[bot.locale], issueOf(ticket), heldId, shortDay(bangkokDay(close.at), bot.locale), close.lines?.changed);
  await say(ctx, talking, row, { messages: [message], ticketIds: [ticket._id] });
  return { did: "asked", personId: person._id };
}

/** What was agreed belongs to one issue: the one named, the one replied to, or else the only open one. */
async function agreementIssue(ctx: MutationCtx, talking: Talking, row: Intake, reference: string | null) {
  if (reference) return (await issueNamed(ctx, talking, reference))?.ticket;
  if (row.quoted !== undefined) {
    const about = await sentAbout(ctx, talking.chat, row.quoted);
    if (about.rows.length === 1 && about.seen.length === 1) return about.seen[0];
  }
  const open = await openInChat(ctx, talking.chat);
  return open.length === 1 ? open[0].ticket : undefined;
}

/** The points are shown first. Nothing counts as agreed before somebody taps "Right". */
async function askAgreed(ctx: MutationCtx, talking: Talking, row: Intake, ticket: Doc<"tickets">, listed: string[]): Promise<Result | Blocked | undefined> {
  const { chat, bot } = talking, owner = await chatOwner(ctx, chat);
  if (!owner) return "LINE_AI_ACT_NO_OWNER";
  if (!mayAct(owner, ticket)) return "LINE_AI_ACT_PERSON";
  if (await saidEnough(ctx, chat)) return undefined;
  const points = listed.map(point => point.replace(/[\s\p{Cc}]+/gu, " ").trim()).filter(Boolean);
  const { person } = await writer(ctx, chat, owner, row);
  const heldId = await hold(ctx, chat, { ticketId: ticket._id, messageId: row.messageId, points, digest: row.senderDigest ?? "unknown" });
  await say(ctx, talking, row, { messages: [agreeMessage(lineTexts[bot.locale], issueOf(ticket), heldId, agreedPoints(points, ticket.projectKey))], ticketIds: [ticket._id] });
  return { did: "asked", personId: person._id };
}

/** "What did we agree?", answered from what was confirmed and nothing else. */
async function sayAgreed(ctx: MutationCtx, talking: Talking, row: Intake, ticket: Doc<"tickets">): Promise<Result | undefined> {
  // Past the answer limit it goes to a person, as any question does.
  if (await saidEnough(ctx, talking.chat)) return undefined;
  const { locale } = talking.bot, found = await currentAgreement(ctx, ticket._id), view = found && await agreementView(ctx, found);
  const agreed = view ? { day: shortDay(bangkokDay(view.at), locale), name: view.by, points: view.points } : undefined;
  await say(ctx, talking, row, { messages: [agreedMessage(lineTexts[locale], issueOf(ticket), agreed)], ticketIds: [ticket._id] });
  return { did: "answered" };
}

/** One row of the table. Undefined: not a thing to do by itself. */
async function carryOut(ctx: MutationCtx, talking: Talking, row: Intake, choice: LineChoice): Promise<Result | Blocked | undefined> {
  const { intent, ref, period } = choice, { chat } = talking;
  if (intent === "skip") return { did: "skipped" };
  if (intent === "how") return await askTeam(ctx, talking, row, choice);
  if (intent === "report") return await openIssue(ctx, talking, row, choice.title!);
  if (intent === "add" || intent === "works") return await onIssue(ctx, talking, row, intent, ref!);
  if (intent === "again") return await askSame(ctx, talking, row, choice);
  if (intent === "agree" || intent === "agreed") {
    const ticket = await agreementIssue(ctx, talking, row, ref);
    return !ticket ? undefined : intent === "agreed" ? await sayAgreed(ctx, talking, row, ticket)
      : await askAgreed(ctx, talking, row, ticket, choice.points);
  }
  if (intent !== "when" && intent !== "status" && intent !== "story") return undefined;
  // Past the answer limit a question goes to a person, so its words are not lost.
  if (await saidEnough(ctx, chat)) return undefined;
  const said = intent === "when" ? await whenIsItReady(ctx, talking, ref ?? "", await teamSender(ctx, chat, row.senderDigest))
    : intent === "status" ? await whatIsOpen(ctx, talking)
    : ref ? await whatHappened(ctx, talking, ref)
    : await catchUp(ctx, talking, period!);
  if (!said) return undefined;
  await say(ctx, talking, row, said);
  return { did: "answered" };
}

/**
 * A reply the AI could not sort goes the way it did before: its words are saved on the issue, or a closed
 * one is asked about. Undefined: there is no such issue, so a person looks.
 */
export async function asReply(ctx: MutationCtx, talking: Talking, row: Intake): Promise<Result | undefined> {
  const about = await sentAbout(ctx, talking.chat, row.quoted!);
  if (!about.seen.length) return undefined;
  const ticket = repliedIssue(about, row.text), owner = ticket && await chatOwner(ctx, talking.chat);
  if (!ticket || !mayAct(owner, ticket)) return undefined;
  // A closed one is opened only on a yes, which is not asked for past the answer limit.
  if (ticket.status === "done" && !await teamSender(ctx, talking.chat, row.senderDigest) && await saidEnough(ctx, talking.chat)) return undefined;
  const { personId, saved } = await keepReply(ctx, talking, ticket, owner, {
    words: row.text, messageId: row.messageId, senderDigest: row.senderDigest, requestId: `line-ai:${row._id}`, files: row.files, turnedAway: row.turnedAway,
    answers: { replyToken: row.replyToken, receivedAt: row.createdAt },
  });
  return saved && { did: saved === "asked" ? "asked" : saved === "told" ? "answered" : "kept", personId };
}

/** The message is dealt with: its words and files are erased, and what was done stays, without them. */
export async function settle(ctx: MutationCtx, row: Intake, result: Result, choice?: LineChoice) {
  await ctx.db.patch(row._id, {
    state: result.did === "skipped" ? "ignored" : "acted", text: "", files: [], turnedAway: undefined, replyToken: undefined, senderCipher: undefined,
    leaseId: undefined, leaseExpiresAt: undefined, outcome: { ...understood(choice), did: result.did }, updatedAt: Date.now(),
  });
}

type Draft = Passed & {
  /** Where the chat is told that it was passed on. */
  tell?: Talking;
};

/** A suggestion for staff, and the chat hears so where the bot may speak. */
export async function passOn(ctx: MutationCtx, row: Intake, { tell, ...passed }: Draft) {
  const says = !!tell && !await saidEnough(ctx, tell.chat);
  await passToStaff(ctx, row, { ...passed, says });
  // Said only now that the suggestion is saved.
  if (says) await say(ctx, tell!, row, { messages: [textMessage(lineTexts[tell!.bot.locale].passed)], ticketIds: [] });
}

/**
 * `talking`: where the bot may speak. `itself`: it may act on this message by itself, which is asked
 * again now and may have changed since the AI was.
 */
export async function actOnChoice(ctx: MutationCtx, row: Intake, input: {
  talking: Talking | null; itself: boolean; connection: Doc<"lineAiConnections">; choice?: LineChoice; warning?: string;
  /** Doing it failed. Nothing is tried again: it goes to a person. */
  failed?: boolean;
  /** A file could not be read. Staff see that on a suggestion; it stops only "nothing to do". */
  unread?: boolean;
}): Promise<Id<"linePeople"> | undefined> {
  const { talking, itself, connection, choice, warning, failed, unread } = input;
  const about = row.quoted !== undefined && talking ? await sentAbout(ctx, talking.chat, row.quoted) : undefined;
  // A reply about an issue the chat may no longer hear of: nothing is done with it, and it gets no answer.
  const hidden = !!about && !about.seen.length;
  // A file nobody read may be the whole point, so "nothing to do" is not believed: staff look.
  const overlooked = !!unread && choice?.intent === "skip";
  let blocked: Blocked | undefined;
  if (talking && itself && !hidden && !warning && !overlooked && choice?.sure) {
    const done = await carryOut(ctx, talking, row, choice);
    if (typeof done === "string") blocked = done;
    else if (done) {
      await settle(ctx, row, done, choice);
      return done.personId;
    }
  }
  // Already a suggestion once, and read again because a file was withdrawn: it stays with a person.
  const again = row.outcome !== undefined;
  if (about && !hidden && !again && !blocked && !failed && !overlooked) {
    const done = await asReply(ctx, talking!, row);
    if (done) {
      await settle(ctx, row, done, choice);
      return done.personId;
    }
  }
  await passOn(ctx, row, {
    connection, choice, warning: warning ?? (blocked && blocked !== "LINE_AI_ACT_PERSON" ? blocked : unread ? "LINE_AI_ATTACHMENT_UNAVAILABLE" : undefined),
    tell: talking && itself && !hidden && !again ? talking : undefined,
  });
  return undefined;
}
