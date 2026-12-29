/** A Request's price never reaches the LINE group it came from. */
import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { periodOfChat, storyOf } from "../../convex/domain/line_story";
import { lineTalkSetup, MINUTE } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineTalkSetup(line);

test("the group hears that a price waits and that it was accepted, never the amount", async () => {
  const f = await setup();
  const id = await f.create("Sales by day");
  const version = async () => ({ id, expectedVersion: (await f.ticket(id)).version });
  await f.t.mutation(api.quotes.setKind, { token: TOKEN.owner, ...await version(), kind: "request" });
  await f.t.mutation(api.quotes.write, { token: TOKEN.owner, ...await version(), baht: 48_250, days: 5, gets: "A list of sales by day", ok: true });
  await f.wait(3 * MINUTE);
  await f.wait();
  const ask = (await f.ticket(id)).quote!.askId!;
  await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id: ask, requestId: "yes", answers: [{ questionId: "start", choices: ["yes"] }] });
  await f.wait(3 * MINUTE);
  await f.wait();
  await f.say("status");
  await f.wait(3 * MINUTE);
  const seen = JSON.stringify([line.pushMessages.mock.calls, line.replyMessages.mock.calls]);
  expect(line.pushMessages).toHaveBeenCalled();
  expect(seen).toContain("Sales by day");
  expect(seen).not.toMatch(/48[,]?250/);
});

test("a Request closed after a no is not in the group's week as fixed", async () => {
  const f = await setup();
  const id = await f.create("Sales by day");
  const version = async () => ({ id, expectedVersion: (await f.ticket(id)).version });
  await f.t.mutation(api.quotes.setKind, { token: TOKEN.owner, ...await version(), kind: "request" });
  await f.t.mutation(api.quotes.write, { token: TOKEN.owner, ...await version(), baht: 48_250, days: 5, gets: "A list of sales by day", ok: true });
  const ask = (await f.ticket(id)).quote!.askId!;
  await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id: ask, requestId: "no", answers: [{ questionId: "start", choices: ["no"] }] });
  await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, ...await version(), status: "done", closing: { problem: "Sales by day", changed: "Too much for now" } });
  const week = await f.t.run(async ctx => periodOfChat(ctx, (await ctx.db.query("lineChats").first())!, "en", "this_week"));
  expect(week.fixed).toEqual([]);
  const story = await f.t.run(async ctx => storyOf(ctx, (await ctx.db.get(id))!, "en"));
  const lines = story.facts.flatMap(fact => fact.lines);
  expect(lines).toContain("Not going ahead");
  expect(lines).not.toContain("Fixed");
});
