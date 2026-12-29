import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { identityTest } from "./identity-harness";
import { MEDIA_ENV } from "./media-fixture";
import { modules } from "./modules";

// First page of the active staff Ticket list.
const STAFF_PAGE_BYTES = 10_450;
// First page of the New staff board lane.
const NEW_LANE_BYTES = 10_050;
// First page of the Acknowledged staff board lane.
const ACKNOWLEDGED_LANE_BYTES = 10_460;
// First page of the In Progress staff board lane.
const IN_PROGRESS_LANE_BYTES = 10_600;
// First page of the Waiting staff board lane.
const WAITING_LANE_BYTES = 10_585;
// First page of the Done staff board lane.
const DONE_LANE_BYTES = 10_620;
// Workflow totals loaded alongside the staff board lanes.
const LANE_TOTALS_BYTES = 79;
// First page of the active customer Ticket list.
const CUSTOMER_PAGE_BYTES = 10_350;
// The same page when every Ticket has a photo.
const CUSTOMER_PAGE_WITH_PHOTOS_BYTES = 13_900;
// Workspace detail for the newest seeded Ticket on the staff list.
const WORKSPACE_TICKET_BYTES = 640;
// First activity page for the same Ticket.
const TICKET_ACTIVITY_BYTES = 1_520;
// First activity page (30 events) for a Ticket with the longest description. Its text is in no status change.
const LONG_TICKET_ACTIVITY_BYTES = 14_800;

beforeEach(() => {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => vi.unstubAllEnvs());

test("Ticket workspace queries stay within their UTF-8 JSON payload budgets", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  for (const project of seed.projects) {
    for (let start = 0; start < 150; start += 25) {
      await t.mutation(internal.seed.largeBatch, { projectId: project.id, sessions: seed.sessions, start });
    }
  }

  const [staff, customer] = seed.sessions;
  const projectId = seed.projects[0].id;
  const args = { projectId, lifecycle: "active" as const, paginationOpts: { numItems: 20, cursor: null } };
  const staffPage = await t.query(api.tickets.pageTickets, { ...args, token: staff });
  const listPages = [{ query: "staff pageTickets", result: staffPage, ceiling: STAFF_PAGE_BYTES }];
  const lanes = [
    ["new", NEW_LANE_BYTES],
    ["acknowledged", ACKNOWLEDGED_LANE_BYTES],
    ["in_progress", IN_PROGRESS_LANE_BYTES],
    ["waiting", WAITING_LANE_BYTES],
    ["done", DONE_LANE_BYTES],
  ] as const;
  for (const [status, ceiling] of lanes) {
    const result = await t.query(api.tickets.pageTickets, { ...args, status, token: staff });
    listPages.push({ query: `staff pageTickets (${status})`, result, ceiling });
  }
  const totals = await t.query(api.tickets.laneTotals, { token: staff, projectId });
  const customerPage = await t.query(api.tickets.pageTickets, { ...args, token: customer });
  listPages.push({ query: "customer pageTickets", result: customerPage, ceiling: CUSTOMER_PAGE_BYTES });
  for (const [name, value] of Object.entries(MEDIA_ENV)) vi.stubEnv(name, value);
  const { page: withoutPhotos } = customerPage;
  await t.run(async ctx => {
    for (const { _id } of withoutPhotos) await ctx.db.patch(_id, { media: Array.from({ length: 10 }, (_, index) => ({ key: `${index}${"a".repeat(31)}`, name: "photo.webp", size: 1, type: "image/webp" })) });
  });
  listPages.push({ query: "customer pageTickets (photos)", result: await t.query(api.tickets.pageTickets, { ...args, token: customer }), ceiling: CUSTOMER_PAGE_WITH_PHOTOS_BYTES });
  await t.run(async ctx => {
    for (const { _id } of withoutPhotos) await ctx.db.patch(_id, { media: [] });
  });

  for (const { query, result } of listPages) expect(result.page, query).toHaveLength(20);
  const id = staffPage.page[0]._id;
  const detail = await t.query(api.tickets.getWorkspaceTicket, { token: staff, projectId, ticket: id });
  const activity = await t.query(api.tickets.pageTicketActivity, {
    token: staff, id, paginationOpts: { numItems: 30, cursor: null },
  });

  const { ticket: { _id: longId } } = await t.mutation(api.tickets.createTextTicket, {
    token: customer, projectKey: "POS", requestId: "payload-long-ticket", title: "Long Ticket", description: "ก".repeat(10_000),
  });
  for (let index = 0; index < 32; index++) {
    const row = (await t.query(api.tickets.getTicket, { token: staff, id: longId }))!;
    await t.mutation(api.tickets.updateTicketStatus, {
      token: staff, id: longId, expectedVersion: row.version, status: index % 2 ? "in_progress" : "waiting",
    });
  }
  // A row written before descriptions left the audit trail has the text on every event.
  await t.run(async ctx => {
    const [older] = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", longId)).order("desc").take(1);
    await ctx.db.patch(older._id, { before: { ...older.before!, description: "ก".repeat(10_000) }, after: { ...older.after!, description: "ก".repeat(10_000) } });
  });
  const longActivity = await t.query(api.tickets.pageTicketActivity, {
    token: staff, id: longId, paginationOpts: { numItems: 30, cursor: null },
  });
  expect(longActivity.page).toHaveLength(30);

  const encoder = new TextEncoder();
  const sizes = [
    ...listPages,
    { query: "staff laneTotals", result: totals, ceiling: LANE_TOTALS_BYTES },
    { query: "staff getWorkspaceTicket", result: detail, ceiling: WORKSPACE_TICKET_BYTES },
    { query: "staff pageTicketActivity", result: activity, ceiling: TICKET_ACTIVITY_BYTES },
    { query: "staff pageTicketActivity (long description)", result: longActivity, ceiling: LONG_TICKET_ACTIVITY_BYTES },
  ].map(({ query, result, ceiling }) => ({ query, bytes: encoder.encode(JSON.stringify(result)).length, ceiling }));
  const sizeSummary = sizes.map(({ query, bytes, ceiling }) => `${query}: ${bytes} B observed / ${ceiling} B ceiling`).join("\n");
    expect(sizes.every(({ bytes, ceiling }) => bytes <= ceiling), `Ticket query payloads\n${sizeSummary}`).toBe(true);

  for (const { query, result } of listPages) {
    for (const row of result.page) {
      expect(Array.from(row.excerpt).length, `${query} ${row._id} description excerpt`).toBeLessThanOrEqual(120);
      if (row.latestReply) {
        expect(Array.from(row.latestReply.excerpt).length, `${query} ${row._id} reply excerpt`).toBeLessThanOrEqual(120);
      }
    }
  }
  expect(detail?._id).toBe(id);
  expect(activity.page.length).toBeGreaterThan(0);
});

// A Ticket with every template page it may have, each with the longest title in both languages and all its pictures.
const TEMPLATE_LIST_BYTES = 8_700;

test("a full list of template pages carries titles, never the files behind them", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, customer] = seed.sessions, id = seed.tickets[1];
  await t.run(async ctx => {
    const { projectId } = (await ctx.db.get(id))!;
    const files = Array.from({ length: 121 }, (_, index) => ({ path: `${String(index).padStart(16, "0")}.avif`, sha256: "a".repeat(64), size: 80_000 }));
    for (let index = 0; index < 20; index++) await ctx.db.insert("ticketPages", {
      ticketId: id, projectId, requestId: `page-${index}`, actorRole: "staff", sessionId: (await ctx.db.query("sessionAdmissions").first())!._id, inputDigest: "b".repeat(64), entryPath: "index.html", state: "published",
      audience: "staff", template: "result", title: { th: "ก".repeat(60), en: "E".repeat(60) }, folder: `pages/${index}/${"c".repeat(16)}`,
      manifest: [], files, totalBytes: 9_000_000, createdAt: index, updatedAt: index, expiresAt: index, publishedAt: index,
    });
  });
  const list = await t.query(api.pages.listTicketPages, { token: staff, id });
  expect(list).toHaveLength(20);
  const bytes = new TextEncoder().encode(JSON.stringify(list)).length;
  expect(bytes, `${bytes} B observed`).toBeLessThanOrEqual(TEMPLATE_LIST_BYTES);
  expect(JSON.stringify(list)).not.toContain(".avif");
  expect(await t.query(api.pages.listTicketPages, { token: customer, id })).toEqual([]);
});
