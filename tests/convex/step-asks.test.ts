import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { parsePlanFile, type StepState } from "../../shared/ticket-steps";
import { fixtures } from "./identity-harness";
import { routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

setupRoutingTestClock();

const QUESTION = "Is tax inside the price?";
const paginationOpts = { numItems: 30, cursor: null };

async function setup(owner: "customer" | "owner" = "customer") {
  const f = await routingFixture();
  const { t, projectId } = f;
  const id = await f.create("Split bills", TOKEN[owner]);
  const row = async () => (await t.run(ctx => ctx.db.get(id))) as Doc<"tickets">;
  const { ticketNumber, projectKey } = await row();
  const ticket = formatTicketNumber(ticketNumber, projectKey);
  const token = TOKEN.owner;
  const read = async () => (await t.query(api.steps.forTicket, { token, id }))!;
  const step = async (part = "totals", key = "build") => (await read()).parts.find(item => item.key === part)!.steps.find(item => item.key === key)!;
  const tick = () => vi.advanceTimersByTime(1_000);
  const send = (target: string, state: StepState, extra: object = {}) => { tick(); return t.mutation(api.steps.update, { token, ticket, updates: [{ target, state }], ...extra }); };
  type Decision = { kind: "ask" | "ok" } | { kind: "answer"; answer: string } | { kind: "customer"; at: number } | { kind: "set"; state: StepState };
  const decide = async (decision: Decision, part = "totals", key = "build") => {
    tick();
    return (await t.mutation(api.steps.decide, { token, id, part, step: key, revision: (await step(part, key)).revision, decision })).eventId!;
  };
  const undo = (eventId: Id<"ticketStepEvents">) => { tick(); return t.mutation(api.steps.undo, { token, eventId }); };
  const asks = (as: string = token) => t.query(api.asks.forTicket, { token: as, ticketId: id });
  const needs = async () => (await t.query(api.tickets.getTicket, { token, id }))!.steps!.needs;
  /** When the answer on screen was given. */
  const saidAt = async () => { const { ask } = await step(); return ask?.state === "answered" ? ask.at : 0; };
  const reply = async (answer: { choices?: string[]; text?: string; other?: string; note?: string }) => {
    tick();
    const open = (await asks(TOKEN.customer)).find(ask => ask.state !== "withdrawn")!;
    return t.mutation(api.asks.answer, { token: TOKEN.customer, id: open.id, answers: [{ questionId: "q1", ...answer }], requestId: crypto.randomUUID() });
  };
  await t.mutation(api.steps.savePlan, { token, ticket, ...parsePlanFile({ screens: { parts: ["Totals", "Receipt"] } }) });
  await t.mutation(api.steps.approve, { token, id, revision: (await read()).revision });
  await send("totals.build", "stuck", { question: QUESTION, choices: ["Inside", "On top"] });
  return { ...f, t, projectId, id, ticket, row, read, step, tick, send, decide, undo, asks, needs, saidAt, reply };
}

test("one tap sends the question alone, and the step waits for the customer instead of staff", async () => {
  const f = await setup();
  expect(await f.needs()).toBe(1);
  await f.decide({ kind: "ask" });
  expect(await f.step()).toMatchObject({ state: "stuck", question: QUESTION, ask: { state: "open", seen: false } });
  expect(await f.needs()).toBe(0);
  expect(await f.row()).toMatchObject({ status: "waiting" });
  // The agent knows it was passed on, and never what was said.
  const agent = (await f.t.query(api.steps.read, { token: TOKEN.owner, ticket: f.ticket })).plan!.parts[0].steps[1];
  expect(agent).toMatchObject({ state: "stuck", withCustomer: true });
  expect(agent).not.toHaveProperty("ask");

  const [ask] = await f.asks(TOKEN.customer);
  const seen = [
    ask, await f.t.query(api.asks.get, { token: TOKEN.customer, id: ask.id }),
    await f.t.query(api.tickets.getTicket, { token: TOKEN.customer, id: f.id }),
    (await f.t.query(api.conversations.page, { token: TOKEN.customer, id: f.id, paginationOpts })).page,
    (await f.t.query(api.inbox.page, { token: TOKEN.customer, projectId: f.projectId, paginationOpts })).page,
  ];
  expect(seen[1]).toMatchObject({ title: QUESTION, questions: [{ prompt: QUESTION, answer: "one", options: [{ label: "Inside" }, { label: "On top" }] }] });
  expect(JSON.stringify(seen)).not.toMatch(/Totals|steps|hasSteps|step:/i);
  // Asking twice is not possible, whoever taps.
  await expect(f.decide({ kind: "ask" })).rejects.toThrow("STEP_CHANGED");
});

test("the customer's reply comes back to the step, and one tap gives it to the agent", async () => {
  const f = await setup();
  await f.decide({ kind: "ask" });
  await f.reply({ choices: ["o2"], note: "Like the menu" });
  expect((await f.step()).ask).toMatchObject({ state: "answered", unsure: false, said: "On top · Like the menu" });
  expect(await f.needs()).toBe(1);

  // Staff use exactly the answer they saw.
  const at = await f.saidAt();
  await f.reply({ choices: ["o1"] });
  await expect(f.decide({ kind: "customer", at })).rejects.toThrow("STEP_CHANGED");
  const eventId = await f.decide({ kind: "customer", at: await f.saidAt() });
  expect(await f.step()).toMatchObject({ state: "in_progress", question: QUESTION, answer: "Inside", answerFrom: "customer" });
  expect(await f.step()).not.toHaveProperty("ask");
  // Work goes on, so the answer can no longer change.
  expect(await f.row()).toMatchObject({ status: "in_progress" });
  await expect(f.reply({ choices: ["o2"] })).rejects.toThrow("ASK_LOCKED");
  await f.undo(eventId);
  expect(await f.step()).toMatchObject({ state: "stuck", ask: { state: "answered", said: "Inside" } });
  expect(await f.needs()).toBe(1);
});

test("a customer who is not sure leaves the decision with staff", async () => {
  const f = await setup();
  await f.decide({ kind: "ask" });
  await f.reply({ choices: ["unsure"] });
  expect((await f.step()).ask).toMatchObject({ state: "answered", unsure: true, said: "Not sure" });
  await expect(f.decide({ kind: "customer", at: await f.saidAt() })).rejects.toThrow("STEP_CHANGED");
  await f.reply({ choices: ["unsure"], note: "Ask my sister" });
  expect((await f.step()).ask).toMatchObject({ said: "Not sure · Ask my sister" });
  await f.decide({ kind: "answer", answer: "Inside" });
  expect(await f.step()).toMatchObject({ state: "in_progress", answer: "Inside" });
  expect(await f.step()).not.toHaveProperty("answerFrom");
  expect(await f.row()).toMatchObject({ status: "in_progress" });
});

test("a question without ready answers is written, and a long reply is kept whole", async () => {
  const f = await setup();
  await f.send("totals.build", "stuck", { question: "What should the receipt say?" });
  await f.decide({ kind: "ask" });
  const text = "Thank you. ".repeat(120).trim();
  await f.reply({ text });
  await f.decide({ kind: "customer", at: await f.saidAt() });
  expect((await f.step()).answer).toBe(text);
});

test("staff answering first, Undo, the agent moving on and removing the part each withdraw the question", async () => {
  const ends: Array<(f: Awaited<ReturnType<typeof setup>>, asked: Id<"ticketStepEvents">) => Promise<unknown>> = [
    f => f.decide({ kind: "answer", answer: "Inside" }),
    (f, asked) => f.undo(asked),
    f => f.send("totals.build", "in_progress"),
    f => f.send("totals.build", "stuck", { question: "Another question?" }),
    f => f.t.mutation(api.steps.edit, { token: TOKEN.owner, id: f.id, edit: { kind: "remove", part: "totals" } }),
  ];
  for (const [index, end] of ends.entries()) {
    const f = await setup();
    const asked = await f.decide({ kind: "ask" });
    f.tick();
    await end(f, asked);
    const row = await f.row();
    expect(row.openAsks, `${index}`).toBeUndefined();
    // Only the question made it wait, so the Ticket is back where it was.
    expect(row.status, `${index}`).toBe("in_progress");
    expect((await f.asks()).map(ask => ask.state), `${index}`).toEqual(["withdrawn"]);
    expect(await f.needs(), `${index}`).toBe(index === 1 || index === 3 ? 1 : 0);
    const plan = await f.t.run(ctx => ctx.db.query("ticketStepPlans").first());
    expect(plan!.asks, `${index}`).toBeUndefined();
  }
});

test("withdrawing the question elsewhere gives the step back to staff, and it can be asked again", async () => {
  const f = await setup();
  const asked = await f.decide({ kind: "ask" });
  // A page or a better sentence for the step leaves the question with the customer.
  await f.send("totals.build", "stuck", { say: "Look at the total.", links: [{ kind: "code", repo: "pos", path: "src/total.ts", start: 1, from: 1, to: 1, text: "const tax = 7;" }] });
  expect(await f.step()).toMatchObject({ say: "Look at the total.", ask: { state: "open" } });
  await expect(f.undo(asked)).rejects.toThrow("STEP_CHANGED");
  f.tick();
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: (await f.asks())[0].id });
  expect(await f.step()).toMatchObject({ state: "stuck", question: QUESTION });
  expect(await f.step()).not.toHaveProperty("ask");
  expect(await f.needs()).toBe(1);
  await f.decide({ kind: "ask" });
  expect(await f.step()).toMatchObject({ ask: { state: "open" } });
  expect((await f.asks()).map(ask => ask.state).sort()).toEqual(["open", "withdrawn"]);
});

test("an answered question cannot be taken back, and a Ticket without a customer cannot ask", async () => {
  const f = await setup();
  const asked = await f.decide({ kind: "ask" });
  await f.reply({ choices: ["o1"] });
  await expect(f.undo(asked)).rejects.toThrow("STEP_CHANGED");
  expect(await f.step()).toMatchObject({ ask: { state: "answered", said: "Inside" } });

  const staffOnly = await setup("owner");
  await expect(staffOnly.decide({ kind: "ask" })).rejects.toThrow("ASK_UNAVAILABLE");
  expect(await staffOnly.step()).toMatchObject({ state: "stuck" });
  expect(await staffOnly.step()).not.toHaveProperty("ask");
});

test("two questions: the Ticket keeps waiting until the last one is settled", async () => {
  const f = await setup();
  await f.send("receipt.design", "stuck", { question: "Which logo?" });
  await f.decide({ kind: "ask" });
  await f.decide({ kind: "ask" }, "receipt", "design");
  expect(await f.needs()).toBe(0);
  await f.decide({ kind: "answer", answer: "The new one" }, "receipt", "design");
  expect(await f.row()).toMatchObject({ status: "waiting" });
  expect((await f.asks(TOKEN.customer)).filter(ask => ask.state === "open")).toHaveLength(1);
  await f.decide({ kind: "answer", answer: "Inside" });
  expect(await f.row()).toMatchObject({ status: "in_progress" });
});

test("a used answer stays as it is while another question is open, and Undo opens it again", async () => {
  const f = await setup();
  await f.send("receipt.design", "stuck", { question: "Which logo?" });
  await f.decide({ kind: "ask" });
  const [first] = await f.asks(TOKEN.customer);
  await f.reply({ choices: ["o1"] });
  await f.decide({ kind: "ask" }, "receipt", "design");
  const used = await f.decide({ kind: "customer", at: await f.saidAt() });
  expect(await f.row()).toMatchObject({ status: "waiting" });
  const change = () => f.t.mutation(api.asks.answer, { token: TOKEN.customer, id: first.id, answers: [{ questionId: "q1", choices: ["o2"] }], requestId: crypto.randomUUID() });
  await expect(change()).rejects.toThrow("ASK_LOCKED");
  await expect(f.t.mutation(api.asks.retract, { token: TOKEN.customer, id: first.id })).rejects.toThrow("ASK_LOCKED");
  expect((await f.asks(TOKEN.customer)).find(ask => ask.id === first.id)).toMatchObject({ state: "answered", locked: true });
  await f.undo(used);
  await change();
  expect((await f.step()).ask).toMatchObject({ state: "answered", said: "On top" });
});

test("a used answer is no reason to keep waiting once staff answer the last question themselves", async () => {
  const f = await setup();
  await f.send("receipt.design", "stuck", { question: "Which logo?" });
  await f.decide({ kind: "ask" });
  await f.reply({ choices: ["o1"] });
  await f.decide({ kind: "ask" }, "receipt", "design");
  await f.decide({ kind: "customer", at: await f.saidAt() });
  await f.decide({ kind: "answer", answer: "The new one" }, "receipt", "design");
  expect(await f.row()).toMatchObject({ status: "in_progress" });

  // The agent moving both at once ends them the same way.
  const both = await setup();
  await both.send("receipt.build", "stuck", { question: "Which logo?" });
  await both.decide({ kind: "ask" });
  await both.reply({ choices: ["o1"] });
  await both.decide({ kind: "ask" }, "receipt", "build");
  both.tick();
  await both.t.mutation(api.steps.update, { token: TOKEN.owner, ticket: both.ticket, updates: [{ target: "totals.build", state: "in_progress" }, { target: "receipt.build", state: "in_progress" }] });
  expect(await both.row()).toMatchObject({ status: "in_progress" });
});

test("something the customer wrote besides keeps the Ticket waiting to be read", async () => {
  const f = await setup();
  await f.decide({ kind: "ask" });
  f.tick();
  await f.t.mutation(api.conversations.send, { token: TOKEN.customer, id: f.id, body: "The printer is new too.", requestId: crypto.randomUUID() });
  await f.reply({ choices: ["o1"] });
  await f.decide({ kind: "customer", at: await f.saidAt() });
  expect(await f.row()).toMatchObject({ status: "waiting", latestReply: { answeredCustomerRequest: true } });
});

test("the agent sending the same question again leaves it, and its reply, where they are", async () => {
  const f = await setup();
  await f.decide({ kind: "ask" });
  await f.send("totals.build", "stuck", { question: QUESTION, choices: ["Inside", "On top"] });
  expect(await f.step()).toMatchObject({ ask: { state: "open" } });
  await f.reply({ choices: ["o1"] });
  await f.send("totals.build", "stuck", { question: QUESTION, choices: ["Inside", "On top"], say: "The total depends on it." });
  await f.send("totals.build", "stuck", { say: "Look at the total." });
  expect(await f.step()).toMatchObject({ say: "Look at the total.", question: QUESTION, choices: ["Inside", "On top"], ask: { state: "answered", said: "Inside" } });
  // Other choices are another question.
  await f.send("totals.build", "stuck", { question: QUESTION, choices: ["Inside", "Both"] });
  expect(await f.step()).not.toHaveProperty("ask");
  expect(await f.needs()).toBe(1);
});

test("bringing a removed part back brings its reply back too", async () => {
  const f = await setup();
  await f.decide({ kind: "ask" });
  await f.reply({ choices: ["o1"] });
  f.tick();
  const { eventId } = await f.t.mutation(api.steps.edit, { token: TOKEN.owner, id: f.id, edit: { kind: "remove", part: "totals" } });
  expect(await f.needs()).toBe(0);
  await f.undo(eventId!);
  expect(await f.step()).toMatchObject({ state: "stuck", ask: { state: "answered", said: "Inside" } });
  expect(await f.needs()).toBe(1);
  const plan = await f.t.run(ctx => ctx.db.query("ticketStepPlans").first());
  expect(plan!.asks).toHaveLength(1);
});

test("a step's question about money is answered by the Ticket's own person, and not by a colleague", async () => {
  const f = await setup(), { t, projectId, id } = f, token = TOKEN.owner;
  const { businessId } = await t.mutation(api.businesses.create, { token, projectId, name: "Baan Suan Clinic" });
  const person = (await f.row()).ownerCustomerId!;
  const som = await t.mutation(fixtures.customer, { username: "som", projectIds: [projectId] });
  await t.run(async ({ db }) => { for (const row of [person, som.customerId]) await db.patch(row, { businessId }); await db.patch(id, { businessId }); });
  await f.send("receipt.build", "stuck", { question: "Which reader?", choices: ["The small one, 4,500 baht", "The large one, 8,000 baht"] });
  const answer = (ask: Id<"customerAsks">, as: string) => { f.tick(); return t.mutation(api.asks.answer, { token: as, id: ask, answers: [{ questionId: "q1", choices: ["o1"] }], requestId: crypto.randomUUID() }); };
  await f.decide({ kind: "ask" }); await f.decide({ kind: "ask" }, "receipt");
  const open = await f.asks(som.session), words = open.find(ask => ask.title === QUESTION)!, money = open.find(ask => ask.title === "Which reader?")!;
  await answer(words.id, som.session);
  await expect(answer(money.id, som.session)).rejects.toThrow("PRICE_OWN_PERSON");
  expect(await t.query(api.asks.get, { token: som.session, id: money.id })).toMatchObject({ ownOnly: true, state: "open" });
  await answer(money.id, TOKEN.customer);
  expect((await f.step("receipt")).ask).toMatchObject({ state: "answered", said: "The small one, 4,500 baht" });
});
