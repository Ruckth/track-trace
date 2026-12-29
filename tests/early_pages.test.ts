import assert from "node:assert/strict";
import test from "node:test";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { askFirstPage, FIRST_MESSAGES, usePaginatedQuery } from "../src/features/tickets/adapters/early-pages";
import { olderCount } from "../src/features/tickets/chat/use-chat-pages";

/** A client that never connects: it answers from `answers` and notes what is asked. */
function fakeClient(answers: Record<string, unknown>) {
  const client = new ConvexReactClient("https://example.invalid");
  const asked: string[] = [];
  const name = (query: Parameters<typeof getFunctionName>[0], args: object) => `${getFunctionName(query)} ${JSON.stringify(args)}`;
  client.watchQuery = ((query: Parameters<typeof getFunctionName>[0], args: object) => ({
    onUpdate: () => () => undefined, journal: () => undefined, localQueryLogs: () => undefined,
    localQueryResult: () => { asked.push(name(query, args)); return answers[name(query, args)]; },
  })) as unknown as typeof client.watchQuery;
  const warmed: string[] = [];
  client.prewarmQuery = (options => { warmed.push(name(options.query, options.args)); }) as typeof client.prewarmQuery;
  return { client, asked, warmed };
}
type Shown = Pick<ReturnType<typeof usePaginatedQuery<typeof api.conversations.page>>, "results" | "status">;
function show(client: ConvexReactClient, id: Id<"tickets">) {
  let shown: Shown | undefined;
  function Messages() {
    const { results, status } = usePaginatedQuery(api.conversations.page, { id }, { initialNumItems: 10 });
    shown = { results, status };
    return null;
  }
  renderToStaticMarkup(createElement(ConvexProvider, { client }, createElement(Messages)));
  return shown;
}
const question = (id: string) => `conversations:page {"id":"${id}","paginationOpts":{"numItems":10,"cursor":null}}`;

test("a page that was asked for early is shown at once, through that one question", () => {
  const id = "early" as Id<"tickets">, message = { _id: "m1" };
  const { client, asked, warmed } = fakeClient({ [question(id)]: { page: [message], isDone: false, continueCursor: "next" } });
  askFirstPage(client, api.conversations.page, { id }, 10, 1000);
  assert.deepEqual(warmed, [question(id)]);
  assert.deepEqual(show(client, id), { results: [message], status: "CanLoadMore" });
  assert.deepEqual([...new Set(asked)], [question(id)], "a second subscription would read the page twice");
});

test("the last page needs no more loading, and an unanswered one is still loading", () => {
  const done = "done" as Id<"tickets">, slow = "slow" as Id<"tickets">;
  const { client } = fakeClient({ [question(done)]: { page: [], isDone: true, continueCursor: "end" } });
  for (const id of [done, slow]) askFirstPage(client, api.conversations.page, { id }, 10, 1000);
  assert.deepEqual(show(client, done), { results: [], status: "Exhausted" });
  assert.deepEqual(show(client, slow), { results: [], status: "LoadingFirstPage" });
});

test("a page nobody asked for early only uses the paginated hook", () => {
  const { client, asked } = fakeClient({});
  assert.deepEqual(show(client, "later" as Id<"tickets">), { results: [], status: "LoadingFirstPage" });
  assert.equal(asked.includes(question("later")), false);
});

test("older messages come in the largest pages the server takes", () => {
  const most = 30; // `conversations:page` refuses more.
  assert.equal(FIRST_MESSAGES + olderCount(FIRST_MESSAGES), most, "the early first page grows into a full one");
  assert.equal(olderCount(most), most);
});
