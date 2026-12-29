/** One problem, many customers, as a LINE group hears it. Made-up people only. */
import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { lineTalkSetup, MINUTE } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const talking = lineTalkSetup(line);
const WORDS = "We found it. A fix comes with the next update.";

test("a chat with two of the Tickets gets the words in one push, and nothing about the shared problem", async () => {
  const f = await talking(), { t } = f, token = TOKEN.owner;
  await t.run(({ db }) => db.patch(f.chatId, { memberCount: 4 }));
  const first = await f.create("Receipt printer prints blank paper"), second = await f.create("Receipt printer prints blank paper again");
  const { sharedId } = await t.mutation(api.same.join, { token, ticketId: second, with: { ticketId: first } });
  await t.mutation(api.same.rename, { token, sharedId, title: "SECRET-TITLE driver" });
  await f.wait(3 * MINUTE); await f.wait(); line.pushMessages.mockClear();
  const page = (await t.query(api.same.get, { token, sharedId }))!;
  expect(page.tickets.map(row => row.line)).toEqual([{ chatId: f.chatId, people: 4 }, { chatId: f.chatId, people: 4 }]);
  const press = (requestId: string, after?: typeof page.send) => t.mutation(api.same.send, {
    token, sharedId, requestId, what: { kind: "reply", body: WORDS }, tickets: [{ id: first }, { id: second }], ...(after ? { after: after.id } : {}),
  });

  const id = await press("taken-back");
  await t.mutation(api.same.undo, { token, sendId: id });
  await f.wait(MINUTE); await f.wait();
  expect(line.pushMessages).not.toHaveBeenCalled();

  await press("goes", (await t.query(api.same.get, { token, sharedId }))!.send);
  await f.wait(10_000); await f.wait(); await f.wait(); await f.wait();
  await f.wait(30_000); await f.wait(); await f.wait();
  expect(line.pushMessages).toHaveBeenCalledTimes(1);
  const said = JSON.stringify(line.pushMessages.mock.calls);
  expect(said.split(WORDS).length - 1).toBe(2);
  expect(said).not.toContain("SECRET-TITLE");
  expect(said).not.toContain(sharedId);
});

test("when LINE does not take the words, the shared problem says which Ticket's chat did not get them", async () => {
  const f = await talking(), { t } = f, token = TOKEN.owner;
  const first = await f.create("Receipt printer prints blank paper"), second = await f.create("Receipt printer prints blank paper again");
  const { sharedId } = await t.mutation(api.same.join, { token, ticketId: second, with: { ticketId: first } });
  await f.wait(3 * MINUTE); await f.wait();
  const items = async () => (await t.query(api.same.get, { token, sharedId }))!.send!.items;
  line.pushMessages.mockResolvedValue("rejected");
  await t.mutation(api.same.send, { token, sharedId, requestId: "goes", what: { kind: "reply", body: WORDS }, tickets: [{ id: first }, { id: second }] });
  await f.wait(10_000); await f.wait(); await f.wait(); await f.wait();
  await f.wait(30_000); await f.wait(); await f.wait();
  expect(line.pushMessages).toHaveBeenCalled();
  // The words are in both Tickets, and neither chat has them.
  expect(await items()).toMatchObject([{ state: "sent", missed: "failed" }, { state: "sent", missed: "failed" }]);
  expect((await t.query(api.line_news.forTicket, { token, ticketId: first }))!.missed).toBe("failed");
});
