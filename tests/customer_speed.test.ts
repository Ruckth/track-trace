// What makes the customer's side quick: small copies of photos, questions asked ahead, and what the tab saw last.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import sharp from "sharp";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { withFirstPaint } from "../scripts/first-paint";
import { smallPicture } from "../server/small-picture";
import { isSending, showSending } from "../src/features/tickets/adapters/conversation";
import { opening } from "../src/features/tickets/adapters/open-early";
import { startCopy } from "../src/app/start-copy";
import { forgetLastSeen, lastSeen } from "../src/lib/last-seen";
import { smallPictureUrl } from "../src/lib/small-picture";

const token = (appId: string) => ({ UPLOADTHING_TOKEN: Buffer.from(JSON.stringify({ apiKey: "secret", appId, regions: ["sin1"] })).toString("base64") });
const photo = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: "#4080c0" } }).jpeg().toBuffer();
const ask = (query: string, env: Record<string, string> = token("shopapp"), answer = () => new Response(new Uint8Array(photo))) => {
  const read: string[] = [];
  return smallPicture(new Request(`https://app.invalid/api/small-picture${query}`), env, async input => { read.push(String(input)); return answer(); }).then(response => ({ response, read }));
};

test("a small picture is a few kilobytes of the app's own photo and stays in caches for a week", async () => {
  const { response, read } = await ask("?key=abc_DEF-123");
  assert.deepEqual(read, ["https://shopapp.ufs.sh/f/abc_DEF-123"]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.match(response.headers.get("cache-control")!, /max-age=604800/);
  const body = Buffer.from(await response.arrayBuffer());
  const { width, height } = await sharp(body).metadata();
  assert.deepEqual([width, height], [213, 160]);
  assert.ok(body.length < photo.length / 5);
});

test("the small picture address never reads anything but one stored file", async () => {
  for (const query of ["", "?key=", "?key=../secret", "?key=a/b", "?key=https://evil.invalid/x", "?key=a%2Fb", "?key=a.b", `?key=${"a".repeat(201)}`]) {
    const { response, read } = await ask(query);
    assert.deepEqual([response.status, read, response.headers.get("cache-control")], [404, [], "no-store"], query);
  }
  for (const env of [{}, { UPLOADTHING_TOKEN: "not a token" }, token("evil.invalid/")]) {
    const { response, read } = await ask("?key=abc", env as Record<string, string>);
    assert.deepEqual([response.status, read], [404, []]);
  }
});

test("a file that is missing, too large or no photo answers 404, so the page shows the original", async () => {
  const large = () => new Response(new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); } }));
  let videoRead = false, videoCancelled = false;
  const video = () => new Response(new ReadableStream({ pull() { videoRead = true; }, cancel() { videoCancelled = true; } }, { highWaterMark: 0 }), { headers: { "content-type": "video/mp4" } });
  for (const answer of [() => new Response("gone", { status: 404 }), () => new Response("a video"), large, video, () => new Response("x", { headers: { "content-length": "99999999" } }), () => { throw new Error("offline"); }]) {
    assert.equal((await ask("?key=abc", token("shopapp"), answer)).response.status, 404);
  }
  assert.deepEqual([videoRead, videoCancelled], [false, true]);
});

test("a small picture keeps an EXIF-rotated phone photo upright", async () => {
  const sideways = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: "#4080c0" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const { response } = await ask("?key=portrait", token("shopapp"), () => new Response(new Uint8Array(sideways), { headers: { "content-type": "image/jpeg" } }));
  assert.equal(response.status, 200);
  const { width, height } = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.deepEqual([width, height], [160, 213]);
});

test("only stored photos have a small address", () => {
  assert.equal(smallPictureUrl("https://shopapp.ufs.sh/f/abc_DEF-123"), "/api/small-picture?key=abc_DEF-123");
  for (const url of ["blob:https://app.invalid/1", "https://fixture.invalid/image.png", "https://shopapp.ufs.sh/f/a/b", "https://shopapp.ufs.sh.evil.invalid/f/abc", "data:image/png;base64,AA"]) assert.equal(smallPictureUrl(url), url);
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

test("a reply with files waits for its upload and is not shown before", () => {
  const { pages, store } = thread();
  showSending(store, { ...sent, media: [{ key: "k", name: "a.png", size: 1, type: "image/png", url: "https://fixture.invalid/a.png" }] });
  assert.equal(pages[0].value.page.length, 2);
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
function open(pathname: string, { language = "en", signedIn = false } = {}) {
  const code = /<script>([\s\S]*)<\/script>/.exec(withFirstPaint(html))![1];
  const root = { innerHTML: "" }, links: { rel: string; href: string }[] = [], classes = new Set<string>();
  const page = { lang: "", classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); } } };
  runInNewContext(code, {
    window: { location: { pathname }, localStorage: { getItem: () => language }, sessionStorage: signedIn ? { __convexAuthJWT_x: "token" } : {} }, navigator: { languages: [] },
    document: { documentElement: page, createElement: () => ({}), head: { append: (link: { rel: string; href: string }) => links.push(link) },
      getElementById: (id: string) => id === "root" ? root : { textContent: '{"app":["/app.js"],"customer":["/customer.js"]}' } },
  });
  return { text: root.innerHTML, lang: page.lang, dark: classes.has("dark"), files: links.map(link => link.href) };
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
  assert.equal(open("/staff").dark, true);
  assert.throws(() => withFirstPaint("<html></html>"), /no stylesheet/);
});

test("the app downloads beside the first script for a visitor, and after it for someone signed in", () => {
  assert.deepEqual(open("/customer/login").files, ["/app.js"]);
  assert.deepEqual(open("/customer", { signedIn: true }).files, []);
});
