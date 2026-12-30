import assert from "node:assert/strict";
import test from "node:test";
import { getFunctionName } from "convex/server";
import { showSeen } from "../src/features/news/adapters/seen";

test("closed news is no longer fresh at once, before the server has answered", () => {
  const queries = [
    { args: { projectId: "p1" }, value: [{ noticeId: "a", fresh: true }, { noticeId: "b", fresh: true }] },
    // Still on its way.
    { args: { projectId: "p2" }, value: undefined },
  ];
  const written: unknown[] = [];
  const store = {
    getAllQueries: () => queries,
    setQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown, value: unknown) => { written.push([getFunctionName(query), args, value]); },
  };
  showSeen(store as unknown as Parameters<typeof showSeen>[0], { noticeId: "a" } as unknown as Parameters<typeof showSeen>[1]);
  assert.deepEqual(written, [["news:mine", { projectId: "p1" }, [{ noticeId: "a", fresh: false }, { noticeId: "b", fresh: true }]]]);
});
