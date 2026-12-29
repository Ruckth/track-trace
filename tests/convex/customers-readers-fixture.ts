/** Two customers in one Project with priced pages, questions, a chat and alerts, and every way to reach a Ticket. */
import { afterEach, beforeEach, expect, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { templateFormData } from "../../shared/ticket-pages";
import { customersFixture } from "./customers-fixture";
import { MEDIA_ENV } from "./media-fixture";
import { askPageView, installPageWorker } from "./page-worker-fixture";

/** The clock, the addresses and the page Worker that these tests need. Called once in each test file. */
export function setupReaders() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
    for (const [name, value] of Object.entries({ ...MEDIA_ENV, MEDIA_CLEANUP_ENABLED: "false", LOCAL_FIXTURES_ENABLED: "true", CONVEX_CLOUD_URL: "http://127.0.0.1:3212",
      CONVEX_SITE_URL: "http://127.0.0.1:3213", TICKET_APP_ORIGINS: "http://127.0.0.1:5173" })) vi.stubEnv(name, value);
    installPageWorker();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
}

const paginationOpts = { numItems: 30, cursor: null };
/** A plan with a price. `asks` is the id of its question: "start" asks to go ahead. */
export const planWithPrice = (asks = "start") => JSON.stringify({ template: "plan", version: 1, title: "Card reader", summary: "What the reader costs", date: "2026-11-20", parts: [
  { type: "flow", heading: "How it goes", lanes: ["Desk"], nodes: [{ id: "a", lane: 0, icon: "calendar", label: "Order", note: "We order it" }, { id: "b", lane: 0, icon: "circle-check", label: "Fit", note: "We fit it" }],
    routes: [{ label: "As planned", path: ["a", "b"] }] },
  { type: "decisions", heading: "Choose", questions: [{ id: asks, prompt: "Start the work?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "Not yet" }] }] },
  { type: "money", heading: "Price", items: [{ id: "reader", icon: "credit-card", label: "Reader", price: 8000, fixed: true }], pay: [{ share: 100, label: "When done" }] },
] });

export async function readersFixture() {
  const f = await customersFixture(), { t, owner, projectId } = f;
  let sequence = 0;
  const tick = () => vi.advanceTimersByTime(1_000);
  const publish = async (id: Id<"tickets">, page = planWithPrice()) => {
    const row = await f.ticket(id);
    const response = await t.raw.withIdentity({ subject: owner }).fetch(`/v1/tickets/${formatTicketNumber(row.ticketNumber, row.projectKey)}/pages`, { method: "POST",
      body: templateFormData(page, []), headers: { Authorization: `Bearer ${owner}`, "Idempotency-Key": `page-${++sequence}` } });
    const { pageId, problems } = await response.json() as { pageId: Id<"ticketPages">; problems?: string[] };
    expect(problems).toBeUndefined();
    await t.mutation(api.pages.sharePage, { token: owner, id, pageId, audience: "customer", requestId: `share-${++sequence}` });
    return pageId;
  };
  const yesNo = async (id: Id<"tickets">, prompt = "Did it print today?") => { tick(); return (await t.mutation(api.asks.sendYesNo, { token: owner, ticketId: id, prompt, requestId: `ask-${++sequence}` })).id; };
  const say = async (token: string, id: Id<"tickets">, body: string) => { tick(); return await t.mutation(api.conversations.send, { token, id, body, requestId: `say-${++sequence}`, requestReply: token === owner ? false : undefined }); };
  const answer = async (token: string, id: Id<"customerAsks">, answers: { questionId: string; choices: string[] }[], extra: { replaces?: number | null } = {}) => {
    tick();
    return await t.mutation(api.asks.answer, { token, id, answers, requestId: `answer-${++sequence}`, ...extra });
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
