// What makes the customer's side quick: small addresses of photos, questions asked ahead, and what the tab saw last.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { withFirstPaint } from "../scripts/first-paint";
import { mediaAddress } from "../shared/media-pass";
import { isSending, messagesOf, showSending } from "../src/features/tickets/adapters/conversation";
import { opening } from "../src/features/tickets/adapters/open-early";
import { DARK_PHONE } from "../src/app/look";
import { startCopy } from "../src/app/start-copy";
import { forgetLastSeen, lastSeen } from "../src/lib/last-seen";
import { smallPictureUrl } from "../src/lib/small-picture";

test("only stored photos have a small address", async () => {
  const address = await mediaAddress("fixture-secret-of-enough-length-0123456789", { session: "s1", ticket: "t1" }, "0".repeat(32));
  assert.equal(smallPictureUrl(address), address.replace(/\/file$/, "/small"));
  for (const url of ["blob:https://app.invalid/1", "https://fixture.invalid/image.png", `${address}/more`, "data:image/png;base64,AA"]) assert.equal(smallPictureUrl(url), url);
});

const row = (extra: Partial<Parameters<typeof opening>[0]> = {}) => ({ _id: "t1" as Id<"tickets">, projectId: "p1" as Id<"projects">, status: "in_progress" as const, ...extra });

test("a row readies what its tap opens: the most pressing question, or the messages", () => {
  const question = (id: string, neededBy?: number) => ({ id: id as Id<"customerAsks">, kind: "questions" as const, title: id, questionCount: 1, sentAt: 1, neededBy });
  const place = { projectId: "p1", ticket: "t1" };
  assert.deepEqual(opening(row()), place);
  assert.deepEqual(opening(row({ openAsks: [question("later"), question("soon", 5)] })), { ...place, ask: "soon" });
  const reply = { role: "staff" as const, at: 1, excerpt: "Which one?", awaitingCustomer: true };
  assert.deepEqual(opening(row({ status: "waiting", latestReply: reply })), { ...place, request: true });
  assert.deepEqual(opening(row({ status: "done", latestReply: { ...reply, awaitingCustomer: false } })), place);
});

type Page = typeof api.conversations.page._returnType;
type Message = Page["page"][number];
const message = (id: string, role: Message["role"], body: string) => ({ _id: id as Id<"ticketMessages">, _creationTime: 1, role, body, media: [] }) as Message;
/** The loaded pages of two issues, as Convex hands them to an optimistic update. */
function thread() {
  const page = (id: string, cursor: string | null, ...messages: Message[]) =>
    ({ args: { id: id as Id<"tickets">, paginationOpts: { numItems: 10, cursor } }, value: { page: messages, isDone: true, continueCursor: "" } as Page });
  const pages = [page("t1", null, message("m2", "staff", "Which model?"), message("m1", "customer", "It stops")), page("t1", "older", message("m0", "customer", "Hello")), page("t2", null)];
  const store = {
    getAllQueries: () => pages,
    setQuery: (_query: unknown, args: object, value: Page) => { pages.find(item => item.args === args)!.value = value; },
  } as unknown as OptimisticLocalStore;
  return { pages, store };
}
const sent = { id: "t1" as Id<"tickets">, body: "  Epson TM-T82 ", requestId: "r1", expectedVersion: 3 };

test("a sent reply stands at the end of its own thread at once, with what it answers", () => {
  const { pages, store } = thread();
  showSending(store, { ...sent, inReplyTo: "m2" as Id<"ticketMessages"> });
  const [first, ...rest] = pages[0].value.page;
  assert.equal(isSending(first), true);
  assert.deepEqual([first.role, first.body, first.quote?.body, first.media], ["customer", "Epson TM-T82", "Which model?", []]);
  assert.deepEqual(rest.map(item => [item._id as string, isSending(item)]), [["m2", false], ["m1", false]]);
  assert.deepEqual([pages[1].value.page.length, pages[2].value.page.length], [1, 0]);
});

test("a sent reply quoting an older-page or attachment-only message keeps its quote", () => {
  const { pages, store } = thread();
  pages[1].value.page[0] = { ...pages[1].value.page[0], body: "", media: [{ key: "k", name: "a.png", size: 1, type: "image/png", url: "https://fixture.invalid/a.png" }] };
  showSending(store, { ...sent, inReplyTo: "m0" as Id<"ticketMessages"> });
  const [first] = pages[0].value.page;
  assert.deepEqual([first.inReplyTo, first.quote?.id, first.quote?.hasMedia], ["m0", "m0", true]);
});

test("a reply with files stands in the chat from the outbox, so the thread does not add it again", () => {
  const { pages, store } = thread();
  showSending(store, { ...sent, media: [{ key: "k", receipt: "r" }] });
  assert.equal(pages[0].value.page.length, 2);
  const media = [{ key: "photo", name: "a.png", size: 1, type: "image/png", url: "blob:a" }];
  const [first, second] = messagesOf({ ...sent, more: ["The rest"] }, 1, undefined, media);
  assert.deepEqual([first.media, second.media], [media, []], "the files stand with the first of its parts");
});

const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => { if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow); else Reflect.deleteProperty(globalThis, "window"); });
function tab(entries: Record<string, string>) {
  const storage = Object.assign(Object.create({
    getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
    removeItem(this: Record<string, string>, key: string) { delete this[key]; },
  }) as Record<string, string>, entries);
  Object.defineProperty(globalThis, "window", { configurable: true, value: { sessionStorage: storage } });
  return storage;
}
const build = new URL("../src/lib/last-seen.ts", import.meta.url).href;

test("what the tab saw last is read only with its sign-in and by the same build, and signing out removes it", () => {
  const kept = { "track-ease.last.projects": JSON.stringify({ build, value: ["POS"] }) }, session = { "__convexAuthJWT_x": "token" };
  tab({ ...kept, ...session });
  assert.deepEqual(lastSeen("projects"), ["POS"]);
  assert.equal(lastSeen("viewer"), undefined);
  tab(kept);
  assert.equal(lastSeen("projects"), undefined, "no sign-in");
  tab({ ...session, "track-ease.last.projects": JSON.stringify({ build: "https://app.invalid/assets/old.js", value: ["POS"] }) });
  assert.equal(lastSeen("projects"), undefined, "another build");
  tab({ ...session, "track-ease.last.projects": "{broken" });
  assert.equal(lastSeen("projects"), undefined);
  const storage = tab({ ...kept, ...session, other: "stays" });
  forgetLastSeen();
  assert.deepEqual(Object.keys(storage), ["__convexAuthJWT_x", "other"]);
});

const html = `<html><head><link rel="stylesheet" crossorigin href="/assets/a.css"></head><body>\n    <div id="root"></div>\n  </body></html>`;
/** Runs the page's own script the way a browser would, before any file has arrived. */
function open(pathname: string, { language = "en", signedIn = false, darkPhone = false } = {}) {
  const code = /<script>([\s\S]*)<\/script>/.exec(withFirstPaint(html))![1];
  const root = { innerHTML: "" }, links: { rel: string; href: string }[] = [], classes = new Set<string>(), bar = { content: "#ffffff" };
  const page = { lang: "", classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); } } };
  runInNewContext(code, {
    window: { location: { pathname }, matchMedia: (query: string) => ({ matches: darkPhone && query === DARK_PHONE }), localStorage: { getItem: () => language }, sessionStorage: signedIn ? { __convexAuthJWT_x: "token" } : {} }, navigator: { languages: [] },
    document: { documentElement: page, querySelector: () => bar, createElement: () => ({}), head: { append: (link: { rel: string; href: string }) => links.push(link) },
      getElementById: (id: string) => id === "root" ? root : { textContent: '{"app":["/app.js"],"customer":["/customer.js"]}' } },
  });
  return { text: root.innerHTML, lang: page.lang, dark: classes.has("dark"), bar: bar.content, files: links.map(link => link.href) };
}

test("the page draws its first screen itself, above the stylesheet that would hold it back", () => {
  const page = withFirstPaint(html);
  assert.doesNotMatch(page.slice(0, page.indexOf("</head>")), /stylesheet/);
  assert.ok(page.indexOf('id="root"') < page.indexOf("<script>") && page.indexOf("<script>") < page.indexOf('rel="stylesheet"'));
  for (const language of ["en", "th"] as const) {
    const screen = open("/customer", { language });
    assert.ok(screen.text.includes(startCopy[language].checkingSession));
    assert.deepEqual([screen.lang, screen.dark], [language, false]);
  }
  // A customer's first screen is as dark as their phone. Staff always start dark.
  for (const [address, darkPhone, dark] of [["/customer", false, false], ["/customer/login", true, true], ["/customer", true, true], ["/staff", false, true], ["/staff", true, true]] as const) {
    const screen = open(address, { darkPhone });
    assert.deepEqual([screen.dark, screen.bar], [dark, dark ? "#15181e" : "#ffffff"], `${address} ${darkPhone}`);
  }
  // Before any style or script the browser itself paints the page, so it has to know that dark is fine.
  assert.match(readFileSync("index.html", "utf8"), /<meta name="color-scheme" content="light dark" \/>[\s\S]*<meta name="theme-color" content="#ffffff" \/>/);
  assert.throws(() => withFirstPaint("<html></html>"), /no stylesheet/);
});

test("the app downloads beside the first script for a visitor, and after it for someone signed in", () => {
  assert.deepEqual(open("/customer/login").files, ["/app.js"]);
  assert.deepEqual(open("/customer", { signedIn: true }).files, []);
});
