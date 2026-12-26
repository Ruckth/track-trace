/**
 * What the bot does by itself with what the AI understood of one message. The AI only picks a row of
 * this table; every fact is read again here, and whatever is unsure or cannot be done goes to a person.
 * Each call is part of one mutation, which also marks the message handled. See docs/line-bots.md.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LineChoice, LineChoiceInput, LineChoiceIssue } from "../../shared/line-choice";
import { lineChoiceLimits } from "../../shared/line-choice";
import { heading, lineTexts, textMessage } from "../../shared/line-messages";
import { addDays, bangkokDay } from "../../shared/planned-day";
import { customerTicketState, validateTicketText } from "../../shared/ticket-state";
import { confirmFixed } from "./asks";
import { lastClose } from "./closings";
import { issueOf, queueDelivery, statusEvent } from "./line_compose";
import { planFiles } from "./line_files";
import { linkToChat } from "./line_news";
import { lineSession } from "./line_people";
import { sentAbout } from "./line_sent";
import { chatTickets } from "./line_story";
import { saveSuggestion, TOLD_WAIT_MS } from "./line_suggestions";
import { maskTags } from "./line_ai_intake";
import {
  addWords, catchUp, chatOwner, issueNamed, keepReply, note, repliedIssue, saidEnough, whatHappened, whatIsOpen, whenIsItReady,
  type Said, type Talking,
} from "./line_talk";
import { askToWork } from "./line_work";
import { createTicketRecord } from "./tickets";

type Intake = Doc<"lineAiIntakes">;
type Outcome = NonNullable<Intake["outcome"]>;
type Result = { did: Outcome["did"]; personId?: Id<"linePeople"> };
/** Why an answer the AI was sure of was not carried out. The words are staff copy. */
type Blocked = "LINE_AI_ACT_NO_OWNER" | "LINE_AI_ACT_CREATE_OFF" | "LINE_AI_ACT_DAILY_ISSUES" | "LINE_AI_ACT_PERSON";

/** New issues the bot opens for one chat in one Bangkok day. */
const ISSUES_A_DAY = 10;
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
    const close = ticket.updatedAt >= since ? await lastClose(ctx, ticket._id) : undefined;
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
  return { text: maskTags(row.text, row.tags), replyTo, issues, answers: [], files: row.files.length };
}

async function say(ctx: MutationCtx, talking: Talking, row: Intake, said: Said) {
  await queueDelivery(ctx, talking, { ...said, answers: { replyToken: row.replyToken, receivedAt: row.createdAt }, spoken: true });
}

/** An operation run as the chat's Ticket owner, under the session of whoever wrote the message. */
async function writer(ctx: MutationCtx, chat: Doc<"lineChats">, owner: Doc<"customers">, row: Intake) {
  const { person, session } = await lineSession(ctx, chat, owner, row.senderDigest);
  return { person, session, as: { ...ctx, actor: { role: "customer" as const, customerId: owner._id }, session } };
}

async function openIssue(ctx: MutationCtx, talking: Talking, row: Intake, title: string): Promise<Result | Blocked> {
  const { chat, bot, project } = talking, texts = lineTexts[bot.locale], now = Date.now();
  const owner = await chatOwner(ctx, chat);
  if (!owner) return "LINE_AI_ACT_NO_OWNER";
  if (!chat.allowCreate) return "LINE_AI_ACT_CREATE_OFF";
  const today = bangkokDay(now), count = chat.itselfOpened?.day === today ? chat.itselfOpened.count : 0;
  if (count >= ISSUES_A_DAY) return "LINE_AI_ACT_DAILY_ISSUES";
  const limited = await saidEnough(ctx, chat);
  // The title is the AI's. The description is what the person wrote, and nothing else.
  const text = validateTicketText(title, row.text);
  const { person, session } = await writer(ctx, chat, owner, row);
  const ticket = await createTicketRecord(ctx, {
    project, ...text, media: [], ownership: { origin: "customer", ownerCustomerId: owner._id },
    author: { sessionId: session._id, actorRole: "customer", actorCustomerId: owner._id, createdVia: "line" }, now,
  });
  await linkToChat(ctx, ticket, chat);
  await ctx.db.patch(chat._id, { itselfOpened: { day: today, count: count + 1 } });
  const left = await planFiles(ctx, talking, ticket._id, { textMessageId: row.messageId, files: row.files }, { sessionId: session._id, customerId: owner._id });
  if (!limited) {
    const extra = left ? texts.fileLeftOut : undefined;
    const message = await askToWork(ctx, talking, ticket, extra)
      ?? textMessage([heading(issueOf(ticket)), texts.sentToTeam, extra].filter(Boolean).join("\n"));
    await say(ctx, talking, row, { messages: [message], ticketIds: [ticket._id] });
  }
  return { did: "opened", personId: person._id };
}

/** The words go on the issue, or a fix is confirmed. Never closes, reopens or changes anything else. */
async function onIssue(
  ctx: MutationCtx, talking: Talking, row: Intake, intent: "add" | "works", reference: string,
): Promise<Result | Blocked | undefined> {
  const { chat, bot } = talking, texts = lineTexts[bot.locale];
  const ticket = (await issueNamed(ctx, talking, reference))?.ticket;
  // It changed since the AI was asked.
  if (!ticket || (intent === "add" && ticket.status === "done")) return undefined;
  const owner = await chatOwner(ctx, chat);
  if (!owner) return "LINE_AI_ACT_NO_OWNER";
  if (ticket.ownerCustomerId !== owner._id) return "LINE_AI_ACT_PERSON";
  // "It works" was said of the Ticket as it was when the AI was asked, as with a tap on an old button.
  if (intent === "works" && ((await statusEvent(ctx, ticket._id))?._creationTime ?? 0) >= row.askedAt!) return "LINE_AI_ACT_PERSON";
  // Closed without asking: there is no fix to confirm.
  if (ticket.status === "done" && ticket.customerCheck === undefined) return "LINE_AI_ACT_PERSON";
  const limited = await saidEnough(ctx, chat);
  const { person, as } = await writer(ctx, chat, owner, row);
  let did: Result["did"] = "added", text = texts.added;
  if (ticket.status !== "done") {
    await addWords(as, ticket._id, row.text, `line-ai:${row._id}`);
    const sent = { textMessageId: row.messageId, files: row.files };
    if (await planFiles(ctx, talking, ticket._id, sent, { sessionId: as.session._id, customerId: owner._id })) text = `${text} ${texts.fileLeftOut}`;
  } else {
    did = "confirmed";
    text = texts.thanks;
    if (ticket.customerCheck === "asked") await confirmFixed.handler(as, { ticketId: ticket._id, fixed: true, expectedVersion: ticket.version });
  }
  if (!limited) await say(ctx, talking, row, note(ticket, text));
  return { did, personId: person._id };
}

/** One row of the table. Undefined: not a thing to do by itself. */
async function carryOut(ctx: MutationCtx, talking: Talking, row: Intake, choice: LineChoice): Promise<Result | Blocked | undefined> {
  const { intent, ref, period } = choice, { chat } = talking;
  if (intent === "skip") return { did: "skipped" };
  if (intent === "report") return await openIssue(ctx, talking, row, choice.title!);
  if (intent === "add" || intent === "works") return await onIssue(ctx, talking, row, intent, ref!);
  if (intent !== "when" && intent !== "status" && intent !== "story") return undefined;
  // Past the answer limit a question goes to a person, so its words are not lost.
  if (await saidEnough(ctx, chat)) return undefined;
  const said = intent === "when" ? await whenIsItReady(ctx, talking, ref ?? "")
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
  if (!ticket || !owner || ticket.ownerCustomerId !== owner._id) return undefined;
  // A closed one is opened only on a yes, which is not asked for past the answer limit.
  if (ticket.status === "done" && await saidEnough(ctx, talking.chat)) return undefined;
  const { personId, saved } = await keepReply(ctx, talking, ticket, owner, {
    words: row.text, messageId: row.messageId, senderDigest: row.senderDigest, requestId: `line-ai:${row._id}`, files: row.files,
    answers: { replyToken: row.replyToken, receivedAt: row.createdAt },
  });
  return saved && { did: saved === "asked" ? "asked" : "kept", personId };
}

type Understood = Pick<Outcome, "intent" | "ref" | "sure">;
const understood = (choice: LineChoice | undefined): Understood =>
  choice ? { intent: choice.intent, ...(choice.ref ? { ref: choice.ref } : {}), sure: choice.sure } : {};

/** The message is dealt with: its words and files are erased, and what was done stays, without them. */
export async function settle(ctx: MutationCtx, row: Intake, result: Result, choice?: LineChoice) {
  await ctx.db.patch(row._id, {
    state: result.did === "skipped" ? "ignored" : "acted", text: "", files: [], replyToken: undefined, senderCipher: undefined,
    leaseId: undefined, leaseExpiresAt: undefined, outcome: { ...understood(choice), did: result.did }, updatedAt: Date.now(),
  });
}

type Draft = {
  connection: Doc<"lineAiConnections">; choice?: LineChoice; warning?: string;
  /** Read for suggestions only, where the bot does not answer by itself. */
  suggestion?: Doc<"lineAiDrafts">["suggestion"];
  /** Where the chat is told that it was passed on. */
  tell?: Talking;
};

/** A suggestion for staff, filled in with what the AI understood. The words stay until it is reviewed. */
export async function passOn(ctx: MutationCtx, row: Intake, { connection, choice, warning, suggestion, tell }: Draft) {
  const now = Date.now(), other = choice?.other;
  const create = choice?.intent === "report" || other?.intent === "report";
  const says = !!tell && !await saidEnough(ctx, tell.chat);
  // A chat that was told waits longer for somebody. One read again keeps the time it has.
  const told = row.outcome?.told ?? says;
  const expiresAt = says && !row.outcome?.told ? now + TOLD_WAIT_MS : row.expiresAt;
  await saveSuggestion(ctx, {
    intakeId: row._id, projectId: row.projectId, state: "review",
    suggestion: suggestion ?? {
      intent: create ? "create" : "clarify", title: choice?.title ?? null, description: null,
      ticketNumber: choice?.ref ?? null, reply: null, evidence: choice?.summary ? [choice.summary] : [],
    },
    warning, ...(told ? { told } : {}),
    ...(choice ? { understood: {
      intent: choice.intent, ...(choice.ref ? { ref: choice.ref } : {}), sure: choice.sure,
      ...(other ? { other: { intent: other.intent, ...(other.ref ? { ref: other.ref } : {}) } } : {}),
    } } : {}),
    connectionRevision: connection.revision, authorizationRevision: connection.authorizationRevision,
    createdAt: now, expiresAt,
  });
  await ctx.db.patch(row._id, {
    state: "draft", replyToken: undefined, senderCipher: undefined, leaseId: undefined, leaseExpiresAt: undefined,
    expiresAt, outcome: { ...understood(choice), did: "passed", ...(told ? { told } : {}) }, updatedAt: now,
  });
  if (expiresAt !== row.expiresAt) {
    // Its files can be withdrawn as long as it waits.
    for (const link of await ctx.db.query("lineAiIntakeFiles").withIndex("by_intake", q => q.eq("intakeId", row._id)).take(2)) {
      await ctx.db.patch(link._id, { expiresAt });
    }
  }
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
  /** A file could not be read. Staff see that on a suggestion; it stops nothing else. */
  unread?: boolean;
}): Promise<Id<"linePeople"> | undefined> {
  const { talking, itself, connection, choice, warning, failed, unread } = input;
  const about = row.quoted !== undefined && talking ? await sentAbout(ctx, talking.chat, row.quoted) : undefined;
  // A reply about an issue the chat may no longer hear of: nothing is done with it, and it gets no answer.
  const hidden = !!about && !about.seen.length;
  let blocked: Blocked | undefined;
  if (talking && itself && !hidden && !warning && choice?.sure) {
    const done = await carryOut(ctx, talking, row, choice);
    if (typeof done === "string") blocked = done;
    else if (done) {
      await settle(ctx, row, done, choice);
      return done.personId;
    }
  }
  // Already a suggestion once, and read again because a file was withdrawn: it stays with a person.
  const again = row.outcome !== undefined;
  if (about && !hidden && !again && !blocked && !failed) {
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
