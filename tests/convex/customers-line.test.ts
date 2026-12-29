/** The LINE chat and the monthly report of a customer with several people. The older LINE tests hold the rule for one person. */
import { expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { backfillStep } from "../../convex/domain/business_backfill";
import { monthStart } from "../../shared/customer-report";
import { lineTexts } from "../../shared/line-messages";
import { fixtures } from "./identity-harness";
import { lineActSetup } from "./line-act-fixture";
import { MINUTE } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const acting = lineActSetup(line), texts = lineTexts.en;
type Businesses = Id<"businesses">;

/** The fixture's group belongs to Baan Suan Clinic, whose people are Nok and Som. Ploy is of Rim Nam Dental. */
async function fixture() {
  const f = await acting(), { t, projectId } = f, token = TOKEN.owner;
  const business = async (name: string) => (await t.mutation(api.businesses.create, { token, projectId, name })).businessId;
  const clinic = await business("Baan Suan Clinic"), dental = await business("Rim Nam Dental");
  const person = async (username: string, businessId: Businesses) => {
    const made = await t.mutation(fixtures.customer, { username });
    const { secret } = await t.mutation(api.identity.createCustomerInvitation, { token, projectId, eligibilityConfirmed: true, businessId });
    await t.mutation(api.identity.joinWithInvitation, { token: made.session, invitation: secret });
    return { id: made.customerId, token: made.session };
  };
  const nok = await person("nok", clinic), som = await person("som", clinic), ploy = await person("ploy", dental);
  const chat = () => t.run(async ({ db }) => (await db.get(f.chatId))!);
  /** Whose chat it is, as staff save it. */
  const give = async (customer?: { businessId: Businesses; personId?: Id<"customers"> } | { name: string }, extra: object = {}) =>
    await t.mutation(api.line.updateChat, { token, chatId: f.chatId, approve: false, joinedAt: f.joinedAt, notify: "own", allowCreate: true, customer, ...extra });
  const setCustomer = async (id: Id<"tickets">, customer: { businessId: Businesses; personId?: Id<"customers"> } | null) =>
    await t.mutation(api.businesses.setTicketCustomer, { token, id, customer, expectedVersion: (await f.ticket(id)).version });
  const move = (personId: Id<"customers">, businessId: Businesses, bring = false) =>
    t.mutation(api.businesses.movePerson, { token, projectId, personId, to: { businessId }, bring });
  /** What was pushed since the last look, once the waiting time has passed. */
  const news = async () => {
    await f.wait(3 * MINUTE); await f.wait(); await f.wait();
    const said = f.pushed().flat().map(message => message.words.join(" "));
    line.pushMessages.mockClear();
    return said;
  };
  const itself = async () => { await f.turn(true, true); await f.wait(); await f.wait(); line.pushMessages.mockClear(); };
  return { ...f, clinic, dental, nok, som, ploy, person, chat, give, setCustomer, move, news, itself };
}

test("staff choose the customer of a chat and, if wanted, one of its people", async () => {
  const f = await fixture(), { clinic, dental, nok, ploy } = f;
  await f.give({ businessId: clinic, personId: nok.id });
  expect(await f.chat()).toMatchObject({ businessId: clinic, ownerCustomerId: nok.id });
  const { assistantRevision } = await f.chat();
  await f.give({ businessId: clinic, personId: nok.id });
  expect((await f.chat()).assistantRevision).toBe(assistantRevision);
  await f.give({ businessId: clinic });
  expect(await f.chat()).toMatchObject({ businessId: clinic, assistantRevision: assistantRevision! + 1 });
  expect(await f.chat()).not.toHaveProperty("ownerCustomerId");
  await expect(f.give({ businessId: clinic, personId: ploy.id })).rejects.toThrow("PERSON_OF_ANOTHER_CUSTOMER");
  // A person who is no member of this Project stands for no chat in it.
  await f.t.mutation(api.projects.removeProjectMember, { token: TOKEN.owner, projectId: f.projectId, customerId: ploy.id });
  await expect(f.give({ businessId: dental, personId: ploy.id })).rejects.toThrow("LINE_OWNER_NOT_PROJECT_MEMBER");
  // An app opened before chats had a customer names the person only.
  await f.give(undefined, { ownerCustomerId: nok.id });
  expect(await f.chat()).toMatchObject({ businessId: clinic, ownerCustomerId: nok.id });
  await f.give({ name: "Café Nine" });
  expect(await f.t.run(async ({ db }) => (await db.get((await db.get(f.chatId))!.businessId!))!.name)).toBe("Café Nine");
  await f.give();
  expect(await f.chat()).not.toHaveProperty("businessId");
});

test("a chat hears of its customer's Tickets, whoever of them they are from, and of no other customer's and no Restricted one", async () => {
  const f = await fixture(), { clinic, dental, nok, som, ploy } = f;
  await f.give({ businessId: clinic, personId: nok.id });
  const id = await f.create("Printer offline", som.token);
  await f.status(id, "in_progress");
  expect((await f.news()).join()).toContain("Printer offline");
  await f.reply(id, "We are on our way");
  expect((await f.news()).join()).toContain("We are on our way");

  // Somebody taps for a Ticket that is a colleague's.
  await f.yesNo(id, "Does it print now?");
  await f.wait(MINUTE); await f.wait();
  const [message] = f.pushed().at(-1)!;
  await f.tap(message.taps.Yes);
  expect(await f.t.run(({ db }) => db.query("questionAnswers").collect())).toMatchObject([{ ticketId: id, customerId: nok.id }]);
  await f.news();

  // It goes to another customer while news waits: nothing more is said about it here, asked or not.
  await f.reply(id, "Not for this group");
  await f.setCustomer(id, { businessId: dental, personId: ploy.id });
  await f.status(id, "in_progress");
  expect(await f.news()).toEqual([]);
  await f.say("POS-0001");
  expect(f.answers().join()).not.toContain("Printer offline");
  expect(await f.t.query(api.line_news.forTicket, { token: TOKEN.owner, ticketId: id })).toBeNull();
  await f.tap(message.taps.No);
  expect(await f.t.run(({ db }) => db.query("questionAnswers").collect())).toHaveLength(1);

  // Back again it is news again, and Restricted it is not, also not for its own person's chat.
  await f.setCustomer(id, { businessId: clinic, personId: nok.id });
  await f.reply(id, "For this group");
  expect((await f.news()).join()).toContain("For this group");
  await f.restrict(id);
  await f.reply(id, "Only in the app");
  await f.status(id, "done");
  expect(await f.news()).toEqual([]);
});

test("a chat with a customer and no person hears the news, and what is written there goes to staff", async () => {
  const f = await fixture(), { clinic, nok } = f;
  await f.give({ businessId: clinic, personId: nok.id });
  const id = await f.create("Printer offline", nok.token);
  await f.give({ businessId: clinic });
  await expect(f.turn(true, true)).rejects.toThrow("LINE_CHAT_OWNER_REQUIRED");
  await f.reply(id, "On it");
  expect((await f.news()).join()).toContain("On it");
  const askId = await f.yesNo(id, "Better now?");
  await f.wait(MINUTE); await f.wait();
  await f.tap(f.pushed().at(-1)![0].taps.Yes);
  expect(await f.t.run(({ db }) => db.query("questionAnswers").collect())).toEqual([]);
  expect((await f.t.run(({ db }) => db.get(askId)))!.state).toBe("open");
  // Ticket of the customer without a person: the group still hears of it.
  await f.setCustomer(id, { businessId: clinic });
  await f.news();
  await f.reply(id, "Still on it");
  expect((await f.news()).join()).toContain("Still on it");
});

test("an issue written in the chat is its customer's, and all its people read it without an alert", async () => {
  const f = await fixture(), { t, clinic, nok, som, ploy, projectId } = f;
  await f.give({ businessId: clinic, personId: nok.id });
  await f.itself();
  f.says({ intent: "report", title: "Kitchen printer" });
  await f.write("The kitchen printer prints nothing");
  const made = (await f.all()).tickets.find(ticket => ticket.title === "Kitchen printer")!;
  expect(made).toMatchObject({ businessId: clinic, ownerCustomerId: nok.id, origin: "customer", createdVia: "line" });
  const read = (who: { token: string }) => t.query(api.tickets.getTicket, { token: who.token, id: made._id });
  // Nobody knows who of the group wrote it, so a colleague reads that it was somebody else, and no name.
  expect([(await read(som))!.sentBy, (await read(nok))!.sentBy]).toEqual(["", undefined]);
  expect([await read(nok), await read(som), await read(ploy)].map(Boolean)).toEqual([true, true, false]);
  await f.reply(made._id, "On it");
  const alerts = async (who: { token: string }) => (await t.query(api.inbox.page, { token: who.token, projectId, paginationOpts: { numItems: 20, cursor: null } })).page.length;
  expect([await alerts(nok), await alerts(som)]).toEqual([1, 0]);

  // Words written in the chat on a colleague's Ticket go on it as the group's, and make nobody a writer there.
  const id = await f.create("Dates are wrong", som.token);
  f.says({ intent: "add", ref: `POS-000${(await f.ticket(id)).ticketNumber}` });
  await f.write("On the receipts");
  expect((await f.all()).messages).toContain("On the receipts");
  expect(await f.ticket(id)).not.toHaveProperty("writers");
  const shown = async (who: string) => (await t.query(api.conversations.page, { token: who, id, paginationOpts: { numItems: 20, cursor: null } })).page[0];
  expect(await shown(som.token)).toMatchObject({ body: "On the receipts", lineName: "" });
  expect(await shown(som.token)).not.toHaveProperty("by");
  expect(await shown(TOKEN.owner)).toMatchObject({ lineName: "Som" });
  expect(await t.run(async ({ db }) => (await db.query("businessProjects").withIndex("by_business", q => q.eq("businessId", clinic)).first())!.contact?.via)).toBe("line");
});

test("when the person of a chat moves, the bot stops acting there; brought along, the chat goes with them", async () => {
  const f = await fixture(), { t, clinic, dental, nok, som } = f;
  await f.give({ businessId: clinic, personId: som.id });
  await f.itself();
  const id = await f.create("Printer offline", som.token), others = await f.create("Till is slow", nok.token);
  await f.move(som.id, dental);
  f.says({ intent: "report", title: "Too late" });
  await f.write("It is broken");
  expect((await f.all()).tickets.map(ticket => ticket.title)).not.toContain("Too late");
  await f.reply(others, "For the clinic");
  expect((await f.news()).join()).toContain("For the clinic");

  await f.move(som.id, clinic);
  await f.move(som.id, dental, true);
  await f.wait();
  expect(await f.chat()).toMatchObject({ businessId: dental, ownerCustomerId: som.id });
  expect(await f.ticket(id)).toMatchObject({ businessId: dental });
  await f.reply(id, "For the dentist"); await f.reply(others, "Not for this group");
  const said = (await f.news()).join();
  expect(said).toContain("For the dentist");
  expect(said).not.toContain("Not for this group");
  expect(await t.run(({ db }) => db.query("businessProjects").withIndex("by_business", q => q.eq("businessId", dental)).collect())).toHaveLength(1);
});

test("a question from the chat is answered only while the chat has the same customer", async () => {
  const f = await fixture(), { t, clinic, dental, nok } = f;
  await f.give({ businessId: clinic, personId: nok.id });
  await f.itself();
  f.says({ intent: "how" });
  await f.write("How do I print a receipt twice?");
  const [question] = await t.run(({ db }) => db.query("lineQuestions").collect());
  expect(question).toMatchObject({ businessId: clinic, ownerCustomerId: nok.id });
  const held = async () => {
    const shown = await t.query(api.line_ready.question, { token: TOKEN.owner, id: question._id });
    return shown && "held" in shown ? shown.held : undefined;
  };
  expect(await held()).toBeUndefined();
  await f.give({ businessId: dental });
  expect(await held()).toBe("owner");
});

/** A clock time in Bangkok. */
const at = (year: number, month: number, day: number, hour = 10) => Date.UTC(year, month - 1, day, hour - 7);
const DECEMBER = monthStart(at(2026, 12, 20));

/** `old`: the group stands under a person from before there were customers, as it was linked then. */
async function reports(old = false) {
  const f = await fixture(), { t, projectId, clinic, nok } = f, token = TOKEN.owner;
  if (!old) await f.give({ businessId: clinic, personId: nok.id });
  const settle = async () => { for (let round = 0; round < 6; round++) await f.wait(); };
  const job = async (when: number) => { vi.setSystemTime(when); await t.mutation(internal.customer_reports.monthly, {}); await settle(); };
  const fixed = async (title: string, by: string, day: number) => {
    vi.setSystemTime(at(2026, 12, day, 9));
    const id = await f.create(title, by);
    vi.setSystemTime(at(2026, 12, day, 15));
    await f.status(id, "done");
    await f.wait();
    return id;
  };
  const rows = () => t.run(({ db }) => db.query("customerReports").collect());
  const list = async () => await t.query(api.customer_reports.list, { token, projectId });
  const send = async (id: Id<"customerReports">) => { await t.mutation(api.customer_reports.send, { token, projectId, id }); await f.wait(10_010); await settle(); };
  const mine = async (who: { token: string }) => (await t.query(api.customer_reports.mine, { token: who.token, projectId })).map(row => row.id);
  const read = async (who: { token: string }, id: string) => await t.query(api.customer_reports.get, { token: who.token, id });
  const told = () => f.pushed().flat().map(message => message.words.join(" ")).filter(words => words.includes("report is ready"));
  return { ...f, job, fixed, rows, list, send, mine, read, told };
}

test("one monthly report for a customer, read by all its people and nobody else's", async () => {
  const f = await reports(), { t, clinic, dental, nok, som, ploy, projectId } = f;
  await f.fixed("Printer offline", nok.token, 3); await f.fixed("Till is slow", som.token, 4);
  const secret = await f.fixed("Secret", nok.token, 5), theirs = await f.fixed("Scanner beeps", ploy.token, 6);
  await f.restrict(secret);
  line.pushMessages.mockClear();
  await f.job(at(2027, 1, 1, 9)); await f.job(at(2027, 1, 2, 9));
  const rows = await f.rows(), own = rows.find(row => row.businessId === clinic)!, other = rows.find(row => row.businessId === dental)!;
  expect(rows).toHaveLength(2);
  expect(own).toMatchObject({ month: DECEMBER, fixed: 2, state: "draft" });
  expect(own.fixedList.map(issue => issue.title)).toEqual(["Printer offline", "Till is slow"]);
  expect((await f.list()).map(row => [row.customer, row.chats]).sort()).toEqual([["Baan Suan Clinic", ["Shop group"]], ["Rim Nam Dental", []]]);

  expect([await f.mine(nok), await f.read(nok, own._id)]).toEqual([[], null]);
  await f.send(own._id); await f.send(other._id);
  for (const who of [nok, som]) {
    expect(await f.mine(who)).toEqual([own._id]);
    expect(await f.read(who, own._id)).toMatchObject({ customer: "Baan Suan Clinic", fixed: 2, fixedList: [{ title: "Printer offline" }, { title: "Till is slow" }] });
    expect(await f.read(who, other._id)).toBeNull();
  }
  expect([await f.mine(ploy), await f.read(ploy, own._id)]).toEqual([[other._id], null]);
  // One line, in the chat of the customer it is about.
  expect(f.told()).toHaveLength(1);
  expect(line.pushMessages.mock.calls.map(([to]) => to)).toEqual(expect.not.arrayContaining(["Cother"]));

  // What went to another customer since has no line on it, for either of them, and Restricted closes a line too.
  await f.setCustomer(theirs, { businessId: clinic });
  expect((await f.read(ploy, other._id))!.fixedList).toEqual([]);
  expect((await f.read(nok, own._id))!.fixedList).toHaveLength(2);
  const till = own.fixedList[1].ticketId;
  await f.setCustomer(till, { businessId: dental });
  expect((await f.read(nok, own._id))!.fixedList.map(issue => issue.title)).toEqual(["Printer offline"]);
  expect((await f.read(ploy, other._id))!.fixedList).toEqual([]);

  // Moved or removed: gone at the next read.
  await f.move(som.id, dental);
  expect([await f.mine(som), await f.read(som, own._id), (await f.read(som, other._id))?.customer]).toEqual([[other._id], null, "Rim Nam Dental"]);
  await t.mutation(api.projects.removeProjectMember, { token: TOKEN.owner, projectId, customerId: nok.id });
  expect([await f.mine(nok), await f.read(nok, own._id)]).toEqual([[], null]);
});

test("a draft is held back when a Ticket on it went to another customer, and nobody's report is made for nobody", async () => {
  const f = await reports(), { clinic, dental, nok, ploy } = f;
  const id = await f.fixed("Printer offline", nok.token, 3);
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.rows();
  await f.setCustomer(id, { businessId: dental });
  await f.send(draft._id);
  expect((await f.rows())[0]).toMatchObject({ state: "draft", blocked: true, businessId: clinic });
  // Made again there is nothing left to say, and the other customer has it instead.
  expect(await f.t.mutation(api.customer_reports.remake, { token: TOKEN.owner, id: draft._id })).toBe(false);
  await f.job(at(2027, 1, 2, 9));
  expect((await f.rows()).map(row => row.businessId)).toEqual([dental]);
  // A customer with nobody in the Project has no reader, so no report.
  await f.t.run(async ({ db }) => { for (const row of await db.query("customerReports").collect()) await db.delete(row._id); });
  await f.t.mutation(api.projects.removeProjectMember, { token: TOKEN.owner, projectId: f.projectId, customerId: ploy.id });
  await f.job(at(2027, 1, 4, 9));
  expect(await f.rows()).toEqual([]);
});

test("a deleted Ticket takes its line out of the reports of everybody who had it", async () => {
  const f = await reports(), { t, clinic, dental, nok, ploy } = f;
  const id = await f.fixed("Printer offline", nok.token, 3);
  await f.fixed("Till is slow", ploy.token, 4);
  await f.job(at(2027, 1, 1, 9));
  await f.setCustomer(id, { businessId: dental });
  const clinicReport = (await f.rows()).find(row => row.businessId === clinic)!;
  expect(clinicReport.fixedList).toHaveLength(1);
  const { forgetInReports } = await import("../../convex/domain/customer_reports");
  await t.run(async ctx => { await forgetInReports(ctx, (await ctx.db.get(id))!); });
  expect((await f.rows()).find(row => row.businessId === clinic)!.fixedList).toEqual([]);
});

test("a group that was linked to a person before there were customers keeps their report, wherever the backfill stands", async () => {
  // 0: it has not started. 1: this person's Tickets have their customer, and the person and the group have not.
  for (const steps of [0, 1, 99]) {
    const f = await reports(true), { t } = f, person = { id: f.customerId, token: TOKEN.customer };
    await f.fixed("Printer offline", person.token, 3);
    const model = (await t.run(({ db }) => db.query("tickets").first()))!;
    await t.run(async ({ db }) => {
      const { _id: _, _creationTime: __, ...row } = model;
      for (let index = 0; index < 60; index++) await db.insert("tickets", { ...row, ticketNumber: 1_000 + index, status: "new", doneAt: undefined });
    });
    expect(await f.chat()).not.toHaveProperty("businessId");
    // Without the job around it, which would do the next step by itself.
    for (let step = 0; step < steps && await t.run(ctx => backfillStep(ctx)); step++);
    const filled = await t.run(async ({ db }) => (await db.query("tickets").collect()).filter(row => row.businessId !== undefined).length);
    expect(filled, String(steps)).toBe([0, 40][steps] ?? 61);
    const whole = (await t.run(({ db }) => db.get(person.id)))!.businessId !== undefined;
    expect(whole, String(steps)).toBe(steps === 99);
    expect((await f.chat()).businessId !== undefined, String(steps)).toBe(whole);
    line.pushMessages.mockClear();
    await f.job(at(2027, 1, 1, 9));
    const [report] = await f.list();
    expect(report.chats, String(steps)).toEqual(["Shop group"]);
    await f.send(report.id);
    expect(f.told(), String(steps)).toHaveLength(1);
    expect(await f.mine(person), String(steps)).toEqual([report.id]);
    vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
    line.pushMessages.mockClear();
  }
});

test("a question that names an amount reaches the group without its words and without a tap that answers it", async () => {
  const f = await fixture(), { clinic, nok } = f;
  await f.give({ businessId: clinic, personId: nok.id });
  const id = await f.create("Card reader", nok.token);
  await f.news();
  const askId = await f.yesNo(id, "The reader costs 4,500 baht. OK?");
  await f.wait(MINUTE); await f.wait();
  const [message] = f.pushed().at(-1)!;
  expect(message.words.join(" ")).toContain(texts.askedSomething);
  expect(message.words.join(" ")).not.toMatch(/4,500|baht|costs/);
  expect(message.taps).toEqual({});
  expect(message.links).toEqual([expect.stringContaining(`ask=${askId}`)]);
  // A tap on Yes of another question, turned to this one, does not answer it either.
  line.pushMessages.mockClear();
  const plain = await f.yesNo(id, "Does it print now?");
  await f.wait(MINUTE); await f.wait();
  const yes = f.pushed().at(-1)![0].taps.Yes;
  await f.tap(yes.split(plain).join(askId));
  expect(await f.t.run(({ db }) => db.query("questionAnswers").collect())).toEqual([]);
  // The own person's yes in the app says no price in the group either.
  await f.t.mutation(api.asks.answer, { token: nok.token, id: askId, answers: [{ questionId: "q1", choices: ["yes"] }], requestId: "yes" });
  expect((await f.news()).join()).not.toMatch(/4,500|baht|costs/);
});

test("pictures a group was shown close with a change of customer, unless the Ticket is that group's customer's now", async () => {
  const f = await fixture(), { t, clinic, dental } = f;
  await f.give({ businessId: clinic });
  /** A Ticket of the group with an open picture, as from before anybody said who it is for. */
  const withPicture = async (name: string) => {
    const id = await f.create(name, TOKEN.owner);
    await t.run(({ db }) => db.insert("chatPictures", { name, ticketId: id, order: 0, state: "ready", width: 10, height: 10, createdAt: Date.now() }));
    return { id, state: () => t.run(async ({ db }) => (await db.query("chatPictures").withIndex("by_name", q => q.eq("name", name)).unique())!.state) };
  };
  const theirs = await withPicture("theirs"), others = await withPicture("others");
  expect(await f.ticket(theirs.id)).not.toHaveProperty("businessId");
  await f.setCustomer(theirs.id, { businessId: clinic }); await f.setCustomer(others.id, { businessId: dental });
  expect([await theirs.state(), await others.state()]).toEqual(["ready", "gone"]);
  await f.setCustomer(theirs.id, { businessId: dental });
  expect(await theirs.state()).toBe("gone");
});

test("pictures a group was shown close when the group gets another customer and the Ticket stays", async () => {
  const f = await fixture(), { t, projectId, clinic, dental, nok, som } = f;
  /** A Ticket of Som's with a page and a photo of the finished work, both open to anybody with their address. */
  const shown = async (title: string) => {
    const id = await f.create(title, som.token), now = Date.now(), names = [`${title}-page`, `${title}-photo`], key = `tickets/${title}`;
    await t.run(async ({ db }) => {
      const sessionId = (await db.query("sessionAdmissions").first())!._id, copy = { ticketId: id, order: 0, state: "ready" as const, width: 10, height: 10, createdAt: now };
      const pageId = await db.insert("ticketPages", { ticketId: id, projectId, requestId: title, actorRole: "staff", sessionId, audience: "customer", template: "guide", folder: "a".repeat(32),
        inputDigest: "digest", entryPath: "index.html", manifest: [], files: [], totalBytes: 1, state: "published", expiresAt: now + 1e10, publishedAt: now, createdAt: now, updatedAt: now });
      await db.insert("chatPictures", { ...copy, name: names[0], pageId });
      await db.patch(id, { media: [{ key, name: "photo.png", size: 3, type: "image/png" }] });
      const eventId = (await db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", id)).first())!._id;
      await db.insert("ticketClosings", { ticketId: id, eventId, problem: "It stopped", changed: "New roller", pictures: [key], by: "staff", sessionId, createdAt: now });
      await db.insert("chatPictures", { ...copy, name: names[1], mediaKey: key });
    });
    return { id, opens: () => Promise.all(names.map(name => t.query(internal.chat_pictures.mayOpen, { name }))) };
  };
  await f.give({ businessId: clinic, personId: som.id });
  const mine = await shown("mine"), shared = await shown("shared");
  await t.mutation(api.conversations.send, { token: nok.token, id: shared.id, body: "Mine too", requestId: "nok" });
  expect([await mine.opens(), await shared.opens()]).toEqual([[true, true], [true, true]]);
  // Staff give the group to another customer by hand, and back.
  await f.give({ businessId: dental });
  expect([await mine.opens(), await shared.opens()]).toEqual([[false, false], [false, false]]);
  await f.give({ businessId: clinic, personId: som.id });
  expect(await mine.opens()).toEqual([true, true]);
  // The group goes with its person, and the Ticket on which Nok wrote does not.
  await f.move(som.id, dental, true); await f.wait(); await f.wait();
  expect([(await f.chat()).businessId, (await f.ticket(mine.id)).businessId, (await f.ticket(shared.id)).businessId]).toEqual([dental, dental, clinic]);
  expect([await mine.opens(), await shared.opens()]).toEqual([[true, true], [false, false]]);
});

test("a chat whose person moved says so, and saving its form as it stands keeps the customer without them", async () => {
  const f = await fixture(), { t, projectId, clinic, dental, som, nok } = f, token = TOKEN.owner;
  await f.give({ businessId: clinic, personId: som.id });
  const listed = async () => (await t.query(api.line.listChats, { token, botId: f.botId })).find(chat => chat._id === f.chatId)!;
  const stays = () => t.query(api.businesses.moveStays, { token, projectId, personId: som.id });
  expect([await listed(), await stays()]).toMatchObject([{ customerName: "Baan Suan Clinic", personName: "som" }, { count: 0, chats: true }]);
  expect(await listed()).not.toHaveProperty("personMoved");
  await f.move(som.id, dental);
  expect(await listed()).toMatchObject({ customerName: "Baan Suan Clinic", personMoved: true });
  // The form leaves them out, as chatCustomer does (tests/customers_screen.test.ts).
  await f.give({ businessId: clinic });
  expect(await listed()).not.toHaveProperty("personMoved");
  await f.give({ businessId: clinic, personId: nok.id });
  expect(await f.chat()).toMatchObject({ businessId: clinic, ownerCustomerId: nok.id });
});
