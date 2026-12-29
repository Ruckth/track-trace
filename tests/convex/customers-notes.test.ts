/** Team notes and the people of a customer: a colleague learns nothing of them, and they stay with their Ticket. */
import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { readersFixture, setupReaders } from "./customers-readers-fixture";

setupReaders();

const paginationOpts = { numItems: 30, cursor: null };
const SECRET = "Zebrawood", WRITER = "Boonsri";

async function fixture() {
  const f = await readersFixture(), { t, projectId } = f;
  // The writer's name stands nowhere else, so an answer that has it can only have it from a note.
  await t.run(({ db }) => db.patch(f.staffId, { name: WRITER }));
  let sequence = 0;
  const note = async (ticketId: Id<"tickets">, body: string) => { f.tick(); return (await t.mutation(api.ticket_notes.add, { token: f.staff, ticketId, body, requestId: `note-${++sequence}` })).id; };
  const notes = async (ticketId: Id<"tickets">) => (await t.query(api.ticket_notes.list, { token: f.owner, ticketId })).notes.map(({ body, by }) => [by, body]);
  /** Every note there is, as it is stored. */
  const stored = () => t.run(({ db }) => db.query("ticketNotes").collect());
  /** Everything the server answers a customer about their Tickets, by the name of the function. */
  const answers = async (token: string, id: Id<"tickets">, askId: Id<"customerAsks">) => {
    const row = await f.ticket(id), who = { token, projectId }, one = { token, id }, search = (words: string) => t.query(api.tickets.searchTickets, { ...who, lifecycle: "active", search: words });
    return {
      list: await t.query(api.tickets.pageTickets, { ...who, lifecycle: "active", paginationOpts }),
      group: await t.query(api.tickets.pageTickets, { ...who, lifecycle: "active", customerGroup: row.customerQueueGroup, paginationOpts }),
      ticket: await t.query(api.tickets.getTicket, one), workspace: await t.query(api.tickets.getWorkspaceTicket, { ...who, ticket: id }),
      byNumber: await search(formatTicketNumber(row.ticketNumber, row.projectKey)), byTitle: await search(row.title), byNote: await search(SECRET), byWriter: await search(WRITER),
      history: await t.query(api.tickets.listTicketActivity, one), historyPage: await t.query(api.tickets.pageTicketActivity, { ...one, paginationOpts }),
      archived: await t.query(api.tickets.ownArchivedTickets, who), archiveState: await t.query(api.tickets.customerArchiveState, { ...one, projectId }),
      chat: await t.query(api.conversations.page, { ...one, paginationOpts }), progress: await t.query(api.conversations.progress, one), request: await t.query(api.conversations.openRequest, one),
      questions: await t.query(api.asks.forTicket, { token, ticketId: id }), question: await t.query(api.asks.get, { token, id: askId }),
      pages: await t.query(api.pages.listTicketPages, one), newestPage: await t.query(api.pages.newestPage, one),
      agreements: await t.query(api.agreements.forTicket, { token, ticketId: id }), fix: await t.query(api.closings.forTicket, { token, ticketId: id }),
      inbox: await t.query(api.inbox.page, { ...who, paginationOpts }), unread: await t.query(api.inbox.unread, who),
      guides: await t.query(api.guides.list, who), fitting: await t.query(api.guides.fitting, { ...who, text: SECRET }), reports: await t.query(api.customer_reports.mine, who),
      projects: await t.query(api.projects.listProjects, { token }),
    };
  };
  return { ...f, note, notes, stored, answers };
}

test("a colleague's answers are the same with and without team notes: no words, no number, no writer", async () => {
  const f = await fixture(), { t, nok, som } = f;
  const { id, askId } = await f.full(() => f.create(nok.token));
  // Whoever of the customer wrote is told of the next reply, so their inbox has something in it.
  await f.say(som.token, id, "It stopped again"); await f.say(f.owner, id, "Thank you, Som");
  const both = async () => [await f.answers(nok.token, id, askId), await f.answers(som.token, id, askId)] as const;
  const before = await both();
  // The colleague does read the Ticket, so that an empty answer proves nothing by mistake.
  for (const read of ["ticket", "workspace", "archiveState", "newestPage"] as const) expect(before[1][read], read).not.toBeNull();
  expect([before[1].list.page.length, before[1].chat.page.length > 1, before[1].questions.length, before[1].inbox.page.length, before[1].unread.length]).toEqual([1, true, 2, 1, 1]);

  const noteId = await f.note(id, `${SECRET}: they owe us for October. @Fah please call them`);
  await f.note(id, `${SECRET} again`);
  const same = async () => { const now = await both(); expect(now).toEqual(before); expect(JSON.stringify(now)).not.toMatch(new RegExp(`${SECRET}|${WRITER}|October`)); };
  await same();
  await t.mutation(api.ticket_notes.edit, { token: f.staff, noteId, body: `${SECRET} is paid` });
  await same();
  await t.mutation(api.ticket_notes.remove, { token: f.staff, noteId });
  await same();
  await t.mutation(api.ticket_notes.restore, { token: f.staff, noteId });
  await same();
  expect(await f.notes(id)).toEqual([[WRITER, `${SECRET} is paid`], [WRITER, `${SECRET} again`]]);

  const token = som.token, ref = formatTicketNumber((await f.ticket(id)).ticketNumber, "POS"), rows = await f.stored();
  for (const refused of [
    t.query(api.ticket_notes.list, { token, ticketId: id }), t.query(api.ticket_notes.people, { token }),
    t.mutation(api.ticket_notes.add, { token, ticketId: id, body: "Mine", requestId: "som-1" }), t.mutation(api.ticket_notes.edit, { token, noteId, body: "Mine" }),
    t.mutation(api.ticket_notes.remove, { token, noteId }), t.mutation(api.ticket_notes.restore, { token, noteId }),
    t.query(api.agent.read, { token, refs: [ref] }), t.mutation(api.agent.note, { token, ref, body: "Mine", requestId: "som-2" }),
  ]) await expect(refused).rejects.toThrow();
  expect(await f.stored()).toEqual(rows);
});

test("when a person or a Ticket goes to another customer, its notes stay on it, once, and are nobody's to read there", async () => {
  const f = await fixture(), { t, owner, staff, projectId, nok, som, ploy, clinic, dental } = f;
  const along = await f.full(() => f.create(som.token, "Goes along")), stays = await f.full(() => f.create(som.token, "Stays"));
  await f.say(nok.token, stays.id, "I saw it too");
  await f.note(along.id, `${SECRET} one`); await f.note(along.id, `${SECRET} two`); await f.note(stays.id, `${SECRET} three`);
  const rows = await f.stored();
  const kept = async () => {
    expect(await f.stored()).toEqual(rows);
    expect([await f.notes(along.id), await f.notes(stays.id)]).toEqual([[[WRITER, `${SECRET} one`], [WRITER, `${SECRET} two`]], [[WRITER, `${SECRET} three`]]]);
    for (const { token } of [nok, som, ploy]) for (const one of [along, stays]) if (await f.reads(token, one.id)) {
      expect(JSON.stringify(await f.answers(token, one.id, one.askId))).not.toMatch(new RegExp(`${SECRET}|${WRITER}`));
    }
  };
  const move = async (businessId: Id<"businesses">, bring: boolean) => {
    f.tick();
    await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: som.id, to: { businessId }, bring });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const readers = async (id: Id<"tickets">) => [await f.reads(nok.token, id), await f.reads(som.token, id), await f.reads(ploy.token, id)];

  // A note is no reason to keep a Ticket back: nobody of the customer wrote it.
  await move(dental, true);
  expect([await readers(along.id), await readers(stays.id)]).toEqual([[false, true, true], [true, false, false]]);
  await kept();
  await move(clinic, false);
  expect([await readers(along.id), await readers(stays.id)]).toEqual([[false, false, true], [true, true, false]]);
  await kept();

  // A note says nothing to the new customer, so the change can still be taken back.
  f.tick();
  const { eventId } = await f.setCustomer(stays.id, { businessId: dental, personId: ploy.id });
  await kept();
  const later = await f.note(stays.id, `${SECRET} four`);
  await t.mutation(api.businesses.undoTicketCustomer, { token: staff, eventId: eventId!, expectedVersion: (await f.ticket(stays.id)).version });
  expect(await readers(stays.id)).toEqual([true, true, false]);
  expect(await f.stored()).toEqual([...rows, expect.objectContaining({ _id: later, ticketId: stays.id })]);

  // Nor is it something that was said, so a Ticket with nothing but notes may be nobody's again.
  const own = await f.create(staff, "Ours", { customer: { businessId: clinic } });
  await f.note(own, `${SECRET} five`);
  await f.setCustomer(own, null);
  expect([await f.reads(nok.token, own), await f.notes(own)]).toEqual([false, [[WRITER, `${SECRET} five`]]]);
});
