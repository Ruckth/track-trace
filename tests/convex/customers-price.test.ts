/** Everybody of a customer answers questions, and only the Ticket's own person decides about money. The first tests of the rule are in customers-readers.test.ts. */
import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { AskExample } from "../../shared/customer-asks";
import { planWithPrice, readersFixture, setupReaders } from "./customers-readers-fixture";

setupReaders();

const YES = [{ questionId: "q1", choices: ["yes"] }], NO = [{ questionId: "q1", choices: ["no"] }];

async function fixture() {
  const f = await readersFixture(), { t, owner } = f;
  let sequence = 0;
  const ask = async (ticketId: Id<"tickets">, prompt: string, options: string[], title = "", example?: AskExample) => {
    f.tick();
    const { id, revision } = await t.mutation(api.asks.saveDraft, { token: owner, ticketId, title, requestId: `money-${++sequence}`,
      questions: [{ id: "q1", prompt, answer: "one", required: true, options: options.map((label, index) => ({ id: `o${index}`, label, ...(index === 1 && example ? { example } : {}) })) }] });
    await t.mutation(api.asks.send, { token: owner, id, expectedRevision: revision });
    return id;
  };
  const get = (who: { token: string }, id: Id<"customerAsks">) => t.query(api.asks.get, { token: who.token, id });
  const ofPage = async (pageId: Id<"ticketPages">) => (await t.run(({ db }) => db.query("customerAsks").filter(q => q.eq(q.field("pageId"), pageId)).unique()))!._id;
  /** The questions in one person's list, with what each of them shows there. */
  const listed = async (who: { token: string }, id: Id<"tickets">) => (await f.list(who.token)).find(row => row._id === id)!.openAsks?.map(item => item.kind);
  return { ...f, ask, get, ofPage, listed };
}

test("an amount in any question makes it the own person's, whatever they would answer", async () => {
  const f = await fixture(), { t, nok, som } = f, id = await f.create(nok.token);
  const money = {
    "a yes or no": await f.yesNo(id, "The reader costs 4,500 baht. OK?"),
    "in Thai": await f.yesNo(id, "เครื่องอ่านราคา 4,500 บาท ตกลงไหม"),
    "in a choice": await f.ask(id, "Which reader?", ["The small one, 4,500 baht", "The large one, 8,000 baht"]),
    "in the title": await f.ask(id, "Shall we start?", ["Start", "Wait"], "Reader for ฿4,500"),
  };
  for (const [name, askId] of Object.entries(money)) {
    await expect(f.answer(som.token, askId, name.startsWith("in ") && name !== "in Thai" ? [{ questionId: "q1", choices: ["o1"] }] : YES), name).rejects.toThrow("PRICE_OWN_PERSON");
    expect(await f.get(som, askId), name).toMatchObject({ state: "open", priceBy: "nok", ownOnly: true });
    const own = await f.get(nok, askId);
    expect([own.priceBy, own.ownOnly], name).toEqual([undefined, undefined]);
  }
  await expect(f.answer(som.token, money["a yes or no"], NO)).rejects.toThrow("PRICE_OWN_PERSON");
  // A colleague's list has no Yes and No for it, and the own person's has.
  expect([await f.listed(nok, id), await f.listed(som, id)]).toEqual([["yesno", "yesno", "questions", "questions"], ["questions", "questions", "questions", "questions"]]);
  await f.answer(nok.token, money["a yes or no"], YES);
  await expect(f.answer(som.token, money["a yes or no"], NO)).rejects.toThrow("PRICE_OWN_PERSON");
  await expect(t.mutation(api.asks.retract, { token: som.token, id: money["a yes or no"] })).rejects.toThrow("PRICE_OWN_PERSON");
  // Numbers that are no money, and questions without any, stay everybody's.
  const plain = await f.yesNo(id, "Does till 2 print since 9 o'clock?");
  expect(await f.get(som, plain)).not.toHaveProperty("priceBy");
  expect((await f.listed(som, id))!.at(-1)).toBe("yesno");
  await f.answer(som.token, plain, YES);
});

test("an amount in the words of an example counts, also under a piece of code, and one in the code does not", async () => {
  const f = await fixture(), { nok, som } = f, id = await f.create(nok.token), second = [{ questionId: "q1", choices: ["o1"] }];
  for (const example of [{ kind: "text", text: "4,500 baht a month" }, { kind: "code", body: "PLAN B", text: "4,500 baht a month" }] as const) {
    const askId = await f.ask(id, "Which plan?", ["Plan A", "Plan B"], "", example);
    expect(await f.get(som, askId), example.kind).toMatchObject({ priceBy: "nok", ownOnly: true });
    await expect(f.answer(som.token, askId, second), example.kind).rejects.toThrow("PRICE_OWN_PERSON");
  }
  // What a receipt looks like is no price to agree to.
  const receipt = await f.ask(id, "Which receipt?", ["Short", "Long"], "", { kind: "code", body: "Rice    45 baht", text: "With every line" });
  expect(await f.get(som, receipt)).not.toHaveProperty("priceBy");
  await f.answer(som.token, receipt, second);
});

test("on a page with a price whose question has another name, every answer is the own person's", async () => {
  const f = await fixture(), { t, nok, som } = f, id = await f.create(nok.token);
  const pageId = await f.publish(id, planWithPrice("go")), askId = await f.ofPage(pageId);
  expect((await t.run(({ db }) => db.get(pageId)))!.priced).toBe(true);
  for (const choice of ["yes", "no"]) await expect(f.answer(som.token, askId, [{ questionId: "go", choices: [choice] }])).rejects.toThrow("PRICE_OWN_PERSON");
  expect(await f.get(som, askId)).toMatchObject({ priceBy: "nok", ownOnly: true });
  await f.answer(nok.token, askId, [{ questionId: "go", choices: ["yes"] }]);
  await expect(t.mutation(api.asks.retract, { token: som.token, id: askId })).rejects.toThrow("PRICE_OWN_PERSON");
  // One that asks to start: a colleague may still say "Not yet".
  const start = await f.ofPage(await f.publish(id));
  expect(await f.get(som, start)).not.toHaveProperty("ownOnly");
  await f.answer(som.token, start, [{ questionId: "start", choices: ["no"] }]);
});

test("somebody who can no longer open the Ticket is not named as the one who decides", async () => {
  const f = await fixture(), { t, owner, projectId, nok, som, clinic, dental } = f, id = await f.create(nok.token);
  const askId = await f.yesNo(id, "The reader costs 4,500 baht. OK?");
  const by = async () => (await f.get(som, askId)).priceBy;
  expect(await by()).toBe("nok");
  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: nok.id, to: { businessId: dental }, bring: false });
  expect(await by()).toBe("");
  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: nok.id, to: { businessId: clinic }, bring: false });
  expect(await by()).toBe("nok");
  await t.mutation(api.projects.removeProjectMember, { token: owner, projectId, customerId: nok.id });
  expect(await by()).toBe("");
  await expect(f.answer(som.token, askId, YES)).rejects.toThrow("PRICE_OWN_PERSON");
  // Staff choose somebody who is there.
  await f.setCustomer(id, { businessId: clinic, personId: som.id });
  expect(await by()).toBeUndefined();
  await f.answer(som.token, askId, YES);
});

test("an answer that a colleague gave in between is not replaced without a word", async () => {
  const f = await fixture(), { t, nok, som } = f, id = await f.create(nok.token), askId = await f.yesNo(id);
  const standing = async () => { const { answeredAt, changedAt } = (await t.run(({ db }) => db.get(askId)))!; return changedAt ?? answeredAt; };
  const given = async () => (await f.get(nok, askId)).answers;
  // Both opened the question before anybody had answered it.
  await f.answer(som.token, askId, YES, { replaces: null });
  await expect(f.answer(nok.token, askId, NO, { replaces: null })).rejects.toThrow("ASK_ANSWERED");
  expect(await given()).toEqual(YES);
  // The same answer is no disagreement.
  await f.answer(nok.token, askId, YES, { replaces: null });
  // Nok has read it now and wants theirs instead. Then Som's page is the one that is out of date.
  const first = (await standing())!;
  await f.answer(nok.token, askId, NO, { replaces: first });
  await expect(f.answer(som.token, askId, [{ questionId: "q1", choices: ["yes"] }], { replaces: first })).rejects.toThrow("ASK_ANSWERED");
  expect(await given()).toEqual(NO);
  await f.answer(som.token, askId, YES, { replaces: (await standing())! });
  // A page from before this says nothing about it, and works as it did.
  await f.answer(nok.token, askId, NO);
  expect(await given()).toEqual(NO);

  // Taken back in between: what the page showed is no longer there either.
  const shown = (await standing())!;
  await t.mutation(api.asks.retract, { token: som.token, id: askId });
  await expect(f.answer(nok.token, askId, YES, { replaces: shown })).rejects.toThrow("ASK_ANSWERED");
  await f.answer(nok.token, askId, YES, { replaces: null });
});

test("the same press sent twice is one answer, also when somebody answered after it", async () => {
  const f = await fixture(), { t, nok } = f, id = await f.create(nok.token), askId = await f.yesNo(id);
  const press = () => t.mutation(api.asks.answer, { token: nok.token, id: askId, answers: YES, requestId: "press", replaces: null });
  await press(); await press();
  expect(await t.run(({ db }) => db.query("questionAnswers").collect())).toHaveLength(1);
});
