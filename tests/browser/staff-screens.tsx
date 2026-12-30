// The staff workspace and some of its parts over data kept in this page, for states a shared backend cannot
// be steered into: a change that has not been answered yet, and a list that has or has not more further down.
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import { mount } from "./mount";
import { staffWorkspaceSearch } from "../../src/app/workspace-search";
import type { Id } from "../../convex/_generated/dataModel";
import { CUSTOMERS_LIMIT } from "../../shared/customers";
import { AppToaster } from "../../src/components/ui/sonner";
import { CustomerPicker } from "../../src/features/customers/customer-picker";
import { LineNotices } from "../../src/features/line/line-notices";
import { NoteField } from "../../src/features/notes/note-field";
import { SameCompose } from "../../src/features/same/same-send";
import { sameDrafts } from "../../src/features/tickets/use-close-sheet";
import { TicketReplyDraftProvider } from "../../src/features/tickets/reply-drafts";
import { StaffWorkspace } from "../../src/features/tickets/staff-workspace";
import { LanguageProvider } from "../../src/lib/i18n";
import "../../src/index.css";

type Row = { _id: string; status: string; version: number };
type Data = { rows: Row[]; more: boolean; detail: Record<string, object>; calls: [string, Record<string, unknown>][] };
declare global { interface Window { staffData: Data & { change: (rows: Row[]) => void }; sameWords: typeof sameDrafts; dialogsAdded: number } }

const project = { _id: "project-1", key: "POS", name: "Point of Sale" };
const row = (number: number) => ({
  _id: `ticket-${number}`, _creationTime: number, projectId: project._id, projectKey: project.key, ticketNumber: number,
  title: `Sample Ticket ${number}`, excerpt: "", description: "", status: "acknowledged", createdAt: number, updatedAt: number, version: 1,
  mediaCount: 0, annotationCount: 0, media: [], annotations: [], lifecycle: "active", origin: "staff", tags: [], tagIds: [],
});
const params = new URLSearchParams(location.search);
const listeners = new Set<() => void>();
const data: Data = {
  rows: [row(1), row(2)], more: params.has("more"), calls: [],
  // A Request its customer said no to, with a step still open.
  detail: { "ticket-1": { kind: "request", needs: ["yes"], steps: { total: 1, done: 0 } } },
};
window.sameWords = sameDrafts;
window.staffData = Object.assign(data, { change: (rows: Row[]) => { data.rows = rows; listeners.forEach(listener => listener()); } });

const queries: Record<string, (args: Record<string, unknown>) => unknown> = {
  // More customers than one list holds, and one that only the server's search finds.
  "line_notices:list": () => ({ on: false, groups: 0, notices: [], pictures: false }),
  "businesses:list": () => ({ more: true, customers: Array.from({ length: CUSTOMERS_LIMIT.list }, (_, number) => ({ businessId: `business-${number}`, name: `Shop ${number}`, open: 0, people: [] })) }),
  "businesses:find": args => String(args.search).toLowerCase().startsWith("far") ? [{ businessId: "business-far", name: "Far Clinic", open: 0, people: [] }] : [],
  "identity:viewer": () => ({ kind: "staff", role: "staff", staffId: "staff-1" }),
  "projects:listProjects": () => [project],
  // With `more`, the pages further down are not reached: each is empty and says that another follows.
  "tickets:pageStaffTickets": args => {
    const { cursor } = args.paginationOpts as { cursor: string | null };
    return { page: cursor ? [] : data.rows.filter(item => item.status !== "done"), isDone: !data.more, continueCursor: `${cursor ?? ""}+` };
  },
  "tickets:getWorkspaceTicket": args => {
    const found = data.rows.find(item => item._id === args.ticket);
    return found ? { ...found, ...data.detail[found._id] } : null;
  },
  "quotes:forTicket": () => ({
    quote: { price: { baht: 500, days: 2, gets: "A new report", at: 1 }, ok: { at: 2 },
      // Agreed, with a day to plan for, or said no to.
      ...params.has("agreed") ? { yes: { at: 3 } } : { no: { at: 3, reason: "Too dear" } } },
    names: {}, person: "Kim", asked: true, asksAtOnce: true, ...params.has("agreed") && { offeredDay: Date.UTC(2030, 0, 2) },
  }),
};
/** A change is written down, and only a send for all is answered. */
const write = (reference: FunctionReference<"mutation">, args: Record<string, unknown>) => {
  data.calls.push([getFunctionName(reference), args]);
  return getFunctionName(reference) === "same:send" ? Promise.resolve("send-1") : new Promise(() => {});
};
const client = {
  url: "http://127.0.0.1:1",
  watchQuery: (reference: FunctionReference<"query">, args: Record<string, unknown> = {}) => {
    let last: { key: string; value: unknown } | undefined;
    return {
      onUpdate: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      // The same answer keeps its identity, as with the real client.
      localQueryResult: () => {
        const value = queries[getFunctionName(reference)]?.(args), key = JSON.stringify(value) ?? "";
        if (last?.key !== key) last = { key, value };
        return last.value;
      },
      journal: () => undefined,
    };
  },
  mutation: write, action: write, prewarmQuery: () => {}, query: () => new Promise(() => {}),
  connectionState: () => ({ isWebSocketConnected: true }), subscribeToConnectionState: () => () => {},
  setAuth: () => {}, clearAuth: () => {},
} as unknown as ConvexReactClient;

function Workspace() {
  return <TicketReplyDraftProvider person="staff-1">
    <StaffWorkspace viewer={{ staffId: "staff-1", name: "Sam", email: "sam@example.test", role: "staff" }} onLogout={async () => {}} />
  </TicketReplyDraftProvider>;
}
const root = createRootRoute({ component: Outlet });
const router = createRouter({
  routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "/staff", validateSearch: staffWorkspaceSearch, component: Workspace })]),
  history: createMemoryHistory({ initialEntries: [`/staff?project=POS&view=${params.get("view") ?? "queue"}${params.has("ticket") ? "&ticket=ticket-1" : ""}`] }),
});

/** The words a note box opens with were kept, as after a look at the reply. */
function Note() {
  const [value, setValue] = useState("Call the shop");
  return <NoteField value={value} onChange={setValue} onSubmit={() => {}} people={[]} label="Note">{null}</NoteField>;
}
const shared = {
  id: "shared-1", title: "Printer", customers: 1, unnamed: 0,
  tickets: [{ id: "ticket-1", ref: "POS-1", title: "Printer", status: "new", hasCustomer: true, customer: "Clinic", customerKey: "clinic" }],
} as unknown as Parameters<typeof SameCompose>[0]["view"];
/** As the dialog does: closing takes the form away, and opening brings a new one. */
function ForAll() {
  const [open, setOpen] = useState(true);
  const kind = params.get("kind") === "reply" ? "reply" : "fixed";
  return <>{open ? <SameCompose view={shared} kind={kind} onClose={() => setOpen(false)} /> : <button type="button" onClick={() => setOpen(true)}>Open again</button>}</>;
}

const picker = <div className="p-4"><CustomerPicker projectId={project._id as Id<"projects">} customers={[]} value={null} onChange={() => {}} label="Customer" /></div>;
const cases: Record<string, ReactNode> = { note: <Note />, same: <ForAll />, picker, news: <LineNotices project={project as unknown as Parameters<typeof LineNotices>[0]["project"]} page />, workspace: <RouterProvider router={router} /> };
mount(<ConvexProvider client={client}><ConvexAuthProvider client={client} api={api.auth}><LanguageProvider>
  {cases[params.get("case") ?? "workspace"]}<AppToaster theme="light" />
</LanguageProvider></ConvexAuthProvider></ConvexProvider>);
