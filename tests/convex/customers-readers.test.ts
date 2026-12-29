/** Every way a customer's people reach a Ticket, asked again after each change of who may read it. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { templateFormData } from "../../shared/ticket-pages";
import { customersFixture } from "./customers-fixture";
import { fixtures } from "./identity-harness";
import { MEDIA_ENV } from "./media-fixture";
import { askPageView, installPageWorker } from "./page-worker-fixture";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
  for (const [name, value] of Object.entries({ ...MEDIA_ENV, MEDIA_CLEANUP_ENABLED: "false", LOCAL_FIXTURES_ENABLED: "true", CONVEX_CLOUD_URL: "http://127.0.0.1:3212",
    CONVEX_SITE_URL: "http://127.0.0.1:3213", TICKET_APP_ORIGINS: "http://127.0.0.1:5173" })) vi.stubEnv(name, value);
  installPageWorker();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const paginationOpts = { numItems: 30, cursor: null };
/** A plan with a price that asks to go ahead. */
const PLAN = JSON.stringify({ template: "plan", version: 1, title: "Card reader", summary: "What the reader costs", date: "2026-11-20", parts: [
  { type: "flow", heading: "How it goes", lanes: ["Desk"], nodes: [{ id: "a", lane: 0, icon: "calendar", label: "Order", note: "We order it" }, { id: "b", lane: 0, icon: "circle-check", label: "Fit", note: "We fit it" }],
    routes: [{ label: "As planned", path: ["a", "b"] }] },
  { type: "decisions", heading: "Choose", questions: [{ id: "start", prompt: "Start the work?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "Not yet" }] }] },
  { type: "money", heading: "Price", items: [{ id: "reader", icon: "credit-card", label: "Reader", price: 8000, fixed: true }], pay: [{ share: 100, label: "When done" }] },
] });

async function readersFixture() {
  const f = await customersFixture(), { t, owner, projectId } = f;
  let sequence = 0;
  const tick = () => vi.advanceTimersByTime(1_000);
  const publish = async (id: Id<"tickets">) => {
    const row = await f.ticket(id);
    const response = await t.raw.withIdentity({ subject: owner }).fetch(`/v1/tickets/${formatTicketNumber(row.ticketNumber, row.projectKey)}/pages`, { method: "POST",
      body: templateFormData(PLAN, []), headers: { Authorization: `Bearer ${owner}`, "Idempotency-Key": `page-${++sequence}` } });
    const { pageId, problems } = await response.json() as { pageId: Id<"ticketPages">; problems?: string[] };
    expect(problems).toBeUndefined();
    await t.mutation(api.pages.sharePage, { token: owner, id, pageId, audience: "customer", requestId: `share-${++sequence}` });
    return pageId;
  };
  const yesNo = async (id: Id<"tickets">, prompt = "Did it print today?") => { tick(); return (await t.mutation(api.asks.sendYesNo, { token: owner, ticketId: id, prompt, requestId: `ask-${++sequence}` })).id; };
  const say = async (token: string, id: Id<"tickets">, body: string) => { tick(); return await t.mutation(api.conversations.send, { token, id, body, requestId: `say-${++sequence}`, requestReply: token === owner ? false : undefined }); };
  const answer = async (token: string, id: Id<"customerAsks">, answers: { questionId: string; choices: string[] }[]) => {
    tick();
    return await t.mutation(api.asks.answer, { token, id, answers, requestId: `answer-${++sequence}` });
  };
  const thread = async (token: string, id: Id<"tickets">) => (await t.query(api.conversations.page, { token, id, paginationOpts })).page;
  const alerts = async (token: string, id?: Id<"tickets">) => (await t.query(api.inbox.page, { token, projectId, paginationOpts })).page
    .filter(item => !id || item.ticketId === id).map(item => item.kind).reverse();
  const list = async (token: string, extra: object = {}) => (await t.query(api.tickets.pageTickets, { token, projectId, lifecycle: "active", paginationOpts, ...extra })).page;
  const session = (id: Id<"customers">) => t.run(async ({ db }) => (await db.query("sessionAdmissions").filter(q => q.eq(q.field("customerId"), id)).first())!._id);

  /** One Ticket with a file, a page, a question, a message and an alert, and every way to reach it. */
  const full = async (create: () => Promise<Id<"tickets">>) => {
    const id = await create();
    await t.run(({ db }) => db.patch(id, { media: [{ key: "tickets/photo", name: "photo.png", size: 3, type: "image/png" }] }));
    const pageId = await publish(id), askId = await yesNo(id);
    await say(owner, id, "We are looking");
    /** What each of them gets, as "all", "nothing" or the list of what was given. */
    const reach = async (who: { token: string; id: Id<"customers"> }) => {
      const { token } = who, row = await f.ticket(id), reference = formatTicketNumber(row.ticketNumber, row.projectKey);
      /** Nothing to read, or refused as something that is not there. Any other failure is a mistake of this test. */
      const given = async (read: Promise<unknown>) => {
        try { const value = await read; return Array.isArray(value) ? value.length > 0 : value !== null && value !== false; }
        catch (error) { if (/UNAVAILABLE|PROJECT_NOT_FOUND/.test(String(error))) return false; throw error; }
      };
      const listed = async (args: object) => (await list(token, args)).filter(item => item._id === id);
      const opened = await t.mutation(api.pages.openPage, { token, id, pageId });
      const found: Record<string, boolean> = {
        list: await given(listed({})), group: await given(listed({ customerGroup: row.customerQueueGroup })),
        search: await given(t.query(api.tickets.searchTickets, { token, projectId, lifecycle: "active", search: reference }).then(result => result.matches)),
        words: await given(t.query(api.tickets.searchTickets, { token, projectId, lifecycle: "active", search: row.title }).then(result => result.matches.filter(item => item._id === id))),
        ticket: await f.reads(token, id), history: await given(t.query(api.tickets.listTicketActivity, { token, id })),
        workspace: await given(t.query(api.tickets.getWorkspaceTicket, { token, projectId, ticket: id })),
        file: await t.query(internal.media_views.mayRead, { session: await session(who.id), ticket: id }),
        pages: await given(t.query(api.pages.listTicketPages, { token, id })), page: opened !== null,
        questions: await given(t.query(api.asks.forTicket, { token, ticketId: id })), question: await given(t.query(api.asks.get, { token, id: askId })),
        chat: await given(thread(token, id)),
      };
      const got = Object.entries(found).filter(([, yes]) => yes).map(([name]) => name);
      return { reach: got.length === Object.keys(found).length ? "all" : got.length ? got : "nothing", url: opened?.url };
    };
    const sees = async (who: { token: string; id: Id<"customers"> }) => (await reach(who)).reach;
    /** The page Worker's question about an address somebody was given before. */
    const stillOpens = async (url: string) => (await askPageView(t, url)).status === 200;
    return { id, pageId, askId, sees, address: async (who: { token: string; id: Id<"customers"> }) => (await reach(who)).url!, stillOpens };
  };
  return { ...f, tick, publish, yesNo, say, answer, thread, alerts, list, full };
}

test("a colleague reaches everything of a Ticket, another customer nothing, and Restricted closes it for all but its person", async () => {
  const f = await readersFixture(), { nok, som, ploy } = f;
  const one = await f.full(() => f.create(nok.token));
  for (const [who, reach] of [[nok, "all"], [som, "all"], [ploy, "nothing"]] as const) expect(await one.sees(who)).toEqual(reach);
  const url = await one.address(som);
  expect(await one.stillOpens(url)).toBe(true);

  await f.say(som.token, one.id, "It stopped again");
  expect(await f.alerts(som.token, one.id)).toEqual([]);
  await f.say(f.owner, one.id, "Thank you, Som");
  expect(await f.alerts(som.token, one.id)).toEqual(["reply"]);

  await f.restrict(one.id);
  for (const [who, reach] of [[nok, "all"], [som, "nothing"], [ploy, "nothing"]] as const) expect(await one.sees(who)).toEqual(reach);
  // An address, and an alert, somebody already had close as well.
  expect(await one.stillOpens(url)).toBe(false);
  expect([await f.alerts(som.token, one.id), await f.t.query(api.inbox.unread, { token: som.token, projectId: f.projectId })]).toEqual([[], []]);
  expect(await f.t.mutation(api.inbox.markTicketRead, { token: som.token, ticketId: one.id })).toBe(false);
  for (const write of [
    f.say(som.token, one.id, "Hello"), f.answer(som.token, one.askId, [{ questionId: "q1", choices: ["yes"] }]),
    f.t.mutation(api.asks.markSeen, { token: som.token, id: one.askId }), f.t.mutation(api.asks.confirmFixed, { token: som.token, ticketId: one.id, fixed: true, expectedVersion: 0 }),
    f.t.mutation(api.tickets.archiveTicket, { token: som.token, id: one.id, expectedVersion: (await f.ticket(one.id)).version }),
  ]) await expect(write).rejects.toThrow(/UNAVAILABLE/);
  // The next news goes to its person only.
  await f.say(f.owner, one.id, "Please keep this one to yourself");
  expect(await f.alerts(nok.token, one.id)).toContain("reply");
  expect(await f.t.run(async ({ db }) => (await db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", one.id)).order("desc").first())!.customerId)).toBe(nok.id);
});

test("a moved, removed or disabled person loses everything at the next read, and what is theirs elsewhere stays", async () => {
  const f = await readersFixture(), { t, owner, nok, som, ploy, dental, clinic, projectId } = f;
  const one = await f.full(() => f.create(nok.token)), theirs = await f.full(() => f.create(ploy.token, "Tray is stuck"));
  const url = await one.address(som);
  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: som.id, to: { businessId: dental }, bring: false });
  expect([await one.sees(som), await one.sees(nok), await one.stillOpens(url), await theirs.sees(som)]).toEqual(["nothing", "all", false, "all"]);

  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: som.id, to: { businessId: clinic }, bring: false });
  expect([await one.sees(som), await one.stillOpens(url), await theirs.sees(som)]).toEqual(["all", true, "nothing"]);
  await t.mutation(api.projects.removeProjectMember, { token: owner, projectId, customerId: som.id });
  expect(await one.stillOpens(url)).toBe(false);
  await expect(f.list(som.token)).rejects.toThrow();
  expect([await f.reads(som.token, one.id), await t.query(api.inbox.unread, { token: som.token, projectId })]).toEqual([false, []]);
  expect(await one.sees(nok)).toBe("all");

  const nokUrl = await one.address(nok);
  await t.mutation(api.identity.setCustomerAccess, { token: owner, customerId: nok.id, status: "disabled" });
  expect(await one.stillOpens(nokUrl)).toBe(false);
  await expect(f.reads(nok.token, one.id)).rejects.toThrow();
  expect(await t.query(internal.media_views.mayRead, { session: await t.run(async ({ db }) => (await db.query("sessionAdmissions").filter(q => q.eq(q.field("customerId"), nok.id)).first())!._id), ticket: one.id })).toBe(false);
});

test("a Ticket of a customer without a person is open to all its people in the Project, and tells all of them", async () => {
  const f = await readersFixture(), { t, staff, nok, som, ploy, clinic, otherProjectId } = f;
  // Somebody of the customer who is in another Project only.
  const elsewhere = await t.mutation(fixtures.customer, { username: "elsewhere" });
  await f.join(elsewhere.session, clinic, otherProjectId);
  const one = await f.full(() => f.create(staff, "Card reader for the clinic", { customer: { businessId: clinic }, toldVia: "phone" }));
  for (const [who, reach] of [[nok, "all"], [som, "all"], [ploy, "nothing"]] as const) expect(await one.sees(who)).toEqual(reach);
  expect(await f.reads(elsewhere.session, one.id)).toBe(false);
  expect([await f.alerts(nok.token, one.id), await f.alerts(som.token, one.id), await f.alerts(ploy.token)]).toEqual([["ask", "ask", "reply"], ["ask", "ask", "reply"], []]);

  // One of them reads it: only their own dot goes. One answers: nobody has to any more.
  await t.mutation(api.asks.markSeen, { token: som.token, id: one.askId });
  const unread = (who: { id: Id<"customers"> }) => t.run(async ({ db }) => (await db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", one.id)).collect())
    .filter(item => item.customerId === who.id && item.askId === one.askId && item.readAt === undefined).length);
  expect([await unread(nok), await unread(som)]).toEqual([1, 0]);
  await f.answer(som.token, one.askId, [{ questionId: "q1", choices: ["yes"] }]);
  expect([await unread(nok), await unread(som)]).toEqual([0, 0]);

  // Restricted for nobody: none of them, and no alert.
  await f.restrict(one.id);
  for (const who of [nok, som, ploy]) expect(await one.sees(who)).toBe("nothing");
  const before = await t.run(async ({ db }) => (await db.query("customerInbox").collect()).length);
  await f.say(f.owner, one.id, "Only for us");
  expect(await t.run(async ({ db }) => (await db.query("customerInbox").collect()).length)).toBe(before);
});

test("before the backfill everybody has what they had, and afterwards nobody has less", async () => {
  const f = await readersFixture(), { t, nok, som } = f;
  // Two people who signed up before customers had names.
  const [ann, ben] = await Promise.all(["ann", "ben"].map(async username => {
    const made = await t.mutation(fixtures.customer, { username, projectIds: [f.projectId] });
    return { token: made.session, id: made.customerId };
  }));
  const one = await f.full(() => f.create(ann.token, "Old printer"));
  expect(await f.ticket(one.id)).not.toHaveProperty("businessId");
  const everybody = async () => { const seen: unknown[] = []; for (const who of [ann, ben, nok, som]) seen.push(await one.sees(who)); return seen; };
  expect(await everybody()).toEqual(["all", "nothing", "nothing", "nothing"]);
  // Half way: the person has a customer already and this Ticket has none yet, or the other way round.
  const [annCustomer] = await t.run(async ({ db }) => [await db.insert("businesses", { name: "ann", nameKey: "ann", madeFor: ann.id, createdAt: 0, updatedAt: 0 })]);
  await t.run(({ db }) => db.patch(one.id, { businessId: annCustomer }));
  expect((await everybody()).slice(1)).toEqual(["nothing", "nothing", "nothing"]);
  await t.run(({ db }) => db.patch(one.id, { businessId: undefined }));
  await t.run(({ db }) => db.patch(ann.id, { businessId: annCustomer }));
  expect((await everybody()).slice(1)).toEqual(["nothing", "nothing", "nothing"]);
  expect(await f.reads(ann.token, one.id)).toBe(true);
  await t.run(({ db }) => db.patch(ann.id, { businessId: undefined }));
  while (!(await t.mutation(internal.businesses.backfill, {})).done);
  expect(await everybody()).toEqual(["all", "nothing", "nothing", "nothing"]);
});

test("lists leave a colleague's Restricted Ticket out without losing their place", async () => {
  const f = await readersFixture(), { t, nok, som, projectId } = f, ids: Id<"tickets">[] = [];
  for (let index = 0; index < 12; index++) {
    f.tick();
    ids.push(await f.create(nok.token, `Printer ${index}`));
    if (index % 2) await f.restrict(ids[index]);
  }
  const all = async (token: string, group?: "active") => {
    const seen: string[] = [];
    for (let cursor: string | null = null, done = false; !done;) {
      const result: Awaited<ReturnType<typeof pageOf>> = await pageOf(token, cursor, group);
      expect(result.page.length).toBeLessThanOrEqual(3);
      seen.push(...result.page.map(row => row._id));
      [cursor, done] = [result.continueCursor, result.isDone];
    }
    return seen;
  };
  const pageOf = (token: string, cursor: string | null, customerGroup?: "active") => t.query(api.tickets.pageTickets, { token, projectId, lifecycle: "active", customerGroup, paginationOpts: { numItems: 3, cursor } });
  expect(await all(nok.token)).toEqual([...ids].reverse());
  expect(await all(som.token)).toEqual(ids.filter((_, index) => index % 2 === 0).reverse());
  expect(await all(som.token, "active")).toEqual(ids.filter((_, index) => index % 2 === 0).reverse());
});

test("search finds what a colleague sent in every way of asking, and a Restricted Ticket shows in no match, count or hint", async () => {
  const f = await readersFixture(), { t, nok, som, ploy, projectId } = f;
  const mine = await f.create(som.token, "เครื่องพิมพ์ใบเสร็จค้าง"), theirs = await f.create(nok.token, "เครื่องพิมพ์ใบเสร็จค้างตอนเช้า"), hidden = await f.create(nok.token, "ลิ้นชักเครื่องพิมพ์เงินเดือน");
  await f.create(ploy.token, "เครื่องพิมพ์ใบเสร็จของคลินิกอื่น");
  await f.restrict(hidden);
  const find = async (who: { token: string }, search: string, extra: object = {}) => {
    const { matches, hasMore } = await t.query(api.tickets.searchTickets, { token: who.token, projectId, lifecycle: "active", search, ...extra });
    return { ids: matches.map(row => row._id).sort(), hasMore };
  };
  const both = { ids: [mine, theirs].sort(), hasMore: false };
  // Printer: in the middle of all four sentences.
  for (const extra of [{}, { activeOnly: true }, { status: "new" }]) expect(await find(som, "เครื่องพิมพ์", extra)).toEqual(both);
  expect((await find(nok, "เครื่องพิมพ์")).ids).toEqual([mine, theirs, hidden].sort());
  // Salary: only in the Restricted one. Nothing answers it, and no weaker match stands in for it.
  expect(await find(som, "เงินเดือน")).toEqual({ ids: [], hasMore: false });
  // Nothing holds all of these words. The ones with the most are shown, and the Restricted one, which has more, does not decide how many that is.
  expect(await find(som, "ลิ้นชัก เงินเดือน เครื่องพิมพ์ nothing")).toEqual(both);
  // Fifty of a colleague's Restricted Tickets do not use up the places of what can be read.
  await t.run(async ({ db }) => {
    const { _id: _, _creationTime: __, ...row } = (await db.get(hidden))!;
    for (let index = 0; index < 60; index++) await db.insert("tickets", { ...row, ticketNumber: 1_000 + index });
  });
  expect(await find(som, "เครื่องพิมพ์")).toEqual(both);
  // Whoever moves away finds nothing of it from the next search on.
  await t.mutation(api.businesses.movePerson, { token: f.owner, projectId, personId: som.id, to: { businessId: f.dental }, bring: false });
  expect((await find(som, "ค้าง")).ids).toEqual([]);
});

test("alerts go to the Ticket's person and to whoever of the customer wrote on it, once each", async () => {
  const f = await readersFixture(), { t, owner, nok, som, projectId } = f, id = await f.create(nok.token);
  const may = await f.person("may", f.clinic);
  await f.say(owner, id, "On it");
  expect([await f.alerts(nok.token), await f.alerts(som.token), await f.alerts(may.token)]).toEqual([["reply"], [], []]);
  await f.say(som.token, id, "It is the front desk one");
  await f.say(som.token, id, "By the door");
  expect((await f.ticket(id)).writers).toEqual([som.id]);
  await f.say(owner, id, "Found it"); await f.say(owner, id, "Fixed it");
  // A second reply takes the place of the unread one, for each of them.
  expect([await f.alerts(nok.token), await f.alerts(som.token), await f.alerts(may.token)]).toEqual([["reply"], ["reply"], []]);
  // Som turns status news off; Nok still gets it.
  await t.mutation(api.inbox.setPreference, { token: som.token, projectId, enabled: false });
  f.tick();
  await t.mutation(api.tickets.updateTicketStatus, { token: owner, id, status: "done", expectedVersion: (await f.ticket(id)).version });
  expect([await f.alerts(nok.token), await f.alerts(som.token)]).toEqual([["reply", "status"], ["reply"]]);
  // A colleague says it is fixed, and may take that back.
  const { version } = await t.mutation(api.asks.confirmFixed, { token: may.token, ticketId: id, fixed: true, expectedVersion: (await f.ticket(id)).version });
  expect((await f.ticket(id)).customerCheck).toBe("confirmed");
  await t.mutation(api.asks.undoConfirmFixed, { token: may.token, ticketId: id, expectedVersion: version });
  await t.mutation(api.asks.confirmFixed, { token: som.token, ticketId: id, fixed: false, expectedVersion: version });
  expect((await f.ticket(id)).status).toBe("in_progress");
  expect((await f.ticket(id)).writers).toEqual([som.id, may.id]);
});

test("an Undo gives a withdrawn question's alert back to those who had not read it", async () => {
  const f = await readersFixture(), { t, owner, staff, nok, som, clinic } = f, id = await f.create(staff, "Reader", { customer: { businessId: clinic } });
  const askId = await f.yesNo(id);
  await t.mutation(api.asks.markSeen, { token: som.token, id: askId });
  f.tick();
  const { withdrawnAt, version } = (await t.mutation(api.asks.withdraw, { token: owner, id: askId }))!;
  expect(await f.alerts(nok.token)).not.toContain("ask");
  f.tick();
  await t.mutation(api.asks.undoWithdraw, { token: owner, id: askId, expectedVersion: version, withdrawnAt });
  const asked = async (who: { token: string }) => (await t.query(api.inbox.unread, { token: who.token, projectId: f.projectId })).filter(item => item.kind === "ask").length;
  expect([await asked(nok), await asked(som)]).toEqual([1, 0]);
});

test("anybody of the customer answers, and only the Ticket's own person accepts a price", async () => {
  const f = await readersFixture(), { t, owner, staff, nok, som, ploy, clinic } = f, id = await f.create(nok.token), pageId = await f.publish(id);
  const askId = (await t.run(({ db }) => db.query("customerAsks").filter(q => q.eq(q.field("pageId"), pageId)).unique()))!._id;
  const yes = [{ questionId: "start", choices: ["yes"] }], no = [{ questionId: "start", choices: ["no"] }];
  const { seen } = { seen: (who: { token: string }) => t.query(api.asks.get, { token: who.token, id: askId }) };
  expect([(await seen(nok)).priceBy, (await seen(som)).priceBy]).toEqual([undefined, "nok"]);
  await expect(f.answer(som.token, askId, yes)).rejects.toThrow("PRICE_OWN_PERSON");
  expect((await t.run(({ db }) => db.get(askId)))!.state).toBe("open");
  await f.answer(som.token, askId, no);
  await expect(f.answer(som.token, askId, yes)).rejects.toThrow("PRICE_OWN_PERSON");
  expect(await t.query(api.asks.get, { token: owner, id: askId })).toMatchObject({ by: "som", answers: no });
  await f.answer(nok.token, askId, yes);
  expect(await t.query(api.asks.get, { token: owner, id: askId })).toMatchObject({ answers: yes });
  await expect(f.answer(som.token, askId, no)).rejects.toThrow("PRICE_OWN_PERSON");
  await expect(t.mutation(api.asks.retract, { token: som.token, id: askId })).rejects.toThrow("PRICE_OWN_PERSON");
  await expect(f.answer(ploy.token, askId, yes)).rejects.toThrow("ASK_UNAVAILABLE");
  await t.mutation(api.asks.retract, { token: nok.token, id: askId });

  // Without a person nobody accepts, until staff say whose it is.
  const shared = await f.create(staff, "Reader", { customer: { businessId: clinic } }), sharedPage = await f.publish(shared);
  const sharedAsk = (await t.run(({ db }) => db.query("customerAsks").filter(q => q.eq(q.field("pageId"), sharedPage)).unique()))!._id;
  for (const who of [nok, som]) await expect(f.answer(who.token, sharedAsk, yes)).rejects.toThrow("PRICE_OWN_PERSON");
  expect((await t.query(api.asks.get, { token: som.token, id: sharedAsk })).priceBy).toBe("");
  await f.setCustomer(shared, { businessId: clinic, personId: som.id });
  await f.answer(som.token, sharedAsk, yes);
});

test("people of one customer read each other's names, and nobody else's customer", async () => {
  const f = await readersFixture(), { t, owner, staff, nok, som, projectId } = f, id = await f.create(nok.token);
  await f.say(nok.token, id, "Mine"); await f.say(som.token, id, "Me too"); await f.say(owner, id, "On it");
  const names = async (token: string) => (await f.thread(token, id)).map(message => message.by ?? "").reverse();
  expect([await names(nok.token), await names(som.token), await names(staff)]).toEqual([["", "som", ""], ["nok", "", ""], ["", "som", ""]]);
  const [mine] = await f.list(nok.token), [colleague] = await f.list(som.token);
  expect([mine.sentBy, colleague.sentBy]).toEqual([undefined, "nok"]);
  for (const row of [mine, colleague, await t.query(api.tickets.getTicket, { token: som.token, id })]) {
    expect(row).not.toHaveProperty("customer");
    expect(JSON.stringify(row)).not.toMatch(/Baan Suan|Rim Nam|businesses/);
  }
  const { page } = await t.query(api.tickets.pageTickets, { token: staff, projectId, lifecycle: "active", paginationOpts });
  expect(page[0]).toMatchObject({ customer: { name: "Baan Suan Clinic" }, hasCustomerOwner: true });
  expect((await t.query(api.tickets.getTicket, { token: staff, id }))!.customer).toEqual({ name: "Baan Suan Clinic", person: "nok" });

  // Som moves away: what they wrote stays, without a name for the others. Staff still see it.
  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: som.id, to: { businessId: f.dental }, bring: false });
  expect([await names(nok.token), await names(staff)]).toEqual([["", "", ""], ["", "som", ""]]);
});

test("the latest reply, a quote and an answer name the colleague who wrote them, and never carry an id", async () => {
  const f = await readersFixture(), { t, projectId, owner, nok, som, ploy, clinic } = f;
  const id = await f.create(nok.token);
  const quoted = await f.say(som.token, id, "It stopped again");
  await t.mutation(api.conversations.send, { token: nok.token, id, body: "On both tills", requestId: "quote-1", inReplyTo: quoted });
  const last = (await f.thread(som.token, id))[0], own = (await f.thread(nok.token, id))[0];
  expect([last.by, last.quote?.by, own.by, own.quote?.by]).toEqual(["nok", undefined, undefined, "som"]);
  /** What each of them reads as the latest reply: in the list, in search and in the Ticket. */
  const latest = async (token: string, args: object = {}) => {
    const [row] = (await f.list(token, args)).filter(item => item._id === id), detail = await t.query(api.tickets.getTicket, { token, id });
    expect(detail!.latestReply?.by).toBe(row.latestReply?.by);
    for (const reply of [row.latestReply, detail!.latestReply]) expect(reply).not.toHaveProperty("from");
    return row.latestReply;
  };
  expect([(await latest(nok.token))?.by, (await latest(som.token))?.by]).toEqual([undefined, "nok"]);
  // Staff know the customer's side from the row itself; the name is in the Ticket.
  expect(await latest(owner)).not.toHaveProperty("by");

  const askId = await f.yesNo(id);
  await f.answer(som.token, askId, [{ questionId: "q1", choices: ["yes"] }]);
  const answeredBy = async (token: string) => (await t.query(api.asks.get, { token, id: askId })).by;
  expect([await answeredBy(nok.token), await answeredBy(som.token), await answeredBy(owner)]).toEqual(["som", undefined, "som"]);
  expect([(await latest(nok.token))?.by, (await latest(som.token))?.by]).toEqual(["som", undefined]);
  // Without the answer and its question the newest message counts again, and it still says who wrote it.
  await t.mutation(api.asks.retract, { token: som.token, id: askId });
  await t.mutation(api.asks.withdraw, { token: owner, id: askId });
  expect((await latest(som.token))?.by).toBe("nok");
  await expect(answeredBy(ploy.token)).rejects.toThrow("UNAVAILABLE");

  // Somebody who moved away is nobody's colleague here any more, so their name goes with them.
  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: nok.id, to: { name: "Café Nine" }, bring: false });
  expect((await latest(som.token))?.by).toBeUndefined();
  expect((await f.thread(som.token, id)).filter(row => row.by !== undefined || row.quote?.by !== undefined)).toEqual([]);
  expect((await f.ticket(id)).businessId).toBe(clinic);
});

test("what one of them put in the archive any of them brings back, and what staff archived stays there", async () => {
  const f = await readersFixture(), { t, staff, nok, som, ploy, projectId } = f;
  const [own, byStaff, secret] = [await f.create(nok.token, "One"), await f.create(nok.token, "Two"), await f.create(nok.token, "Three")];
  const archive = async (token: string, id: Id<"tickets">) => { f.tick(); await t.mutation(api.tickets.archiveTicket, { token, id, expectedVersion: (await f.ticket(id)).version }); };
  await archive(som.token, own); await archive(staff, byStaff);
  await archive(nok.token, secret); await f.restrict(secret);
  const archived = async (who: { token: string }) => (await t.query(api.tickets.ownArchivedTickets, { token: who.token, projectId })).map(row => row._id);
  expect([await archived(nok), await archived(som), await archived(ploy)]).toEqual([[secret, own], [own], []]);
  const restore = async (token: string, id: Id<"tickets">) => t.mutation(api.tickets.restoreOwnTicket, { token, id, expectedVersion: (await f.ticket(id)).version });
  await expect(restore(som.token, secret)).rejects.toThrow("TICKET_UNAVAILABLE");
  await expect(restore(som.token, byStaff)).rejects.toThrow("TICKET_UNAVAILABLE");
  await expect(restore(ploy.token, own)).rejects.toThrow("TICKET_UNAVAILABLE");
  await restore(som.token, own);
  expect((await f.ticket(own)).lifecycle).toBe("active");
});

test("staff say who a new Ticket is for, a customer cannot, and a retry is the same Ticket", async () => {
  const f = await readersFixture(), { t, staff, nok, som, ploy, dental, clinic, projectId } = f;
  for (const extra of [{ customer: { businessId: dental } }, { customer: { name: "Café Nine" } }, { toldVia: "phone" as const }])
    await expect(f.create(nok.token, "Mine", extra)).rejects.toThrow("STAFF_ONLY");
  await expect(f.create(staff, "Reader", { customer: { businessId: dental, personId: nok.id } })).rejects.toThrow("PERSON_OF_ANOTHER_CUSTOMER");
  const send = (customer: { businessId: Id<"businesses"> } | { name: string }) => t.mutation(api.tickets.createTicket, { token: staff, projectId, title: "Reader", description: "", media: [], requestId: "same", customer, toldVia: "visit" });
  const id = await send({ name: "Café Nine" });
  expect(await send({ name: "Café Nine" })).toBe(id);
  await expect(send({ businessId: clinic })).rejects.toThrow("REQUEST_ID_CONFLICT");
  expect(await t.query(api.tickets.getTicket, { token: staff, id })).toMatchObject({ customer: { name: "Café Nine" }, toldVia: "visit", origin: "staff" });
  for (const who of [nok, som, ploy]) expect(await f.reads(who.token, id)).toBe(false);
});
