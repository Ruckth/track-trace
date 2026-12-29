// @vitest-environment node
// Videos sent with a message go on its Ticket. LINE and the AI are fakes; the files go to the real app
// Worker, run on this computer, so it takes them the way the app sends them.
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { LineChoice } from "../../shared/line-choice";
import { lineTexts } from "../../shared/line-messages";
import { GRANT_HEADER, makeGrant, mediaObject, PIECE_BYTES, readGrant } from "../../shared/media-pass";
import { MEDIA_SECRET, startAppWorker } from "../app-worker-host";
import { lineIssueSetup } from "./line-issue-fixture";
import { lineTalkSetup, MINUTE } from "./line-talk-fixture";
import { MEDIA_ENV } from "./media-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({
  pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn(), getContent: vi.fn(),
  getVideo: vi.fn(), getPreview: vi.fn(), preparation: vi.fn(),
}));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const base = lineTalkSetup(line);
const texts = lineTexts.en;
const real = fetch;
let app: Awaited<ReturnType<typeof startAppWorker>>;
let says: Partial<LineChoice>;
/** Runs once, while the first file is on its way to the Worker. */
let onUpload: (() => unknown) | undefined;
let photo: { bytes: Uint8Array; mimeType: string };

/** The start of an MP4, and then filler. */
function mp4(size = 2_000, fill = 7) {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")]);
  return bytes;
}
let film: { bytes: Uint8Array; mimeType: string };

beforeAll(async () => { app = await startAppWorker(); }, 60_000);
afterAll(async () => { await app.stop(); });
beforeEach(async () => {
  onUpload = undefined;
  says = { intent: "report", title: "Printer stopped" };
  film = { bytes: mp4(), mimeType: "video/mp4" };
  photo = { bytes: new Uint8Array(await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 20, g: 90, b: 40 } } }).jpeg().toBuffer()), mimeType: "image/jpeg" };
  vi.stubEnv("LINE_AI_ENABLED", "true");
  vi.stubEnv("MEDIA_FILES_URL", MEDIA_ENV.MEDIA_FILES_URL);
  vi.stubEnv("MEDIA_FILES_SECRET", MEDIA_SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith(`${MEDIA_ENV.MEDIA_FILES_URL}/u/`)) {
      const during = onUpload;
      onUpload = undefined;
      await during?.();
      // The Worker goes by the real clock and the test by its own, so only the end time of the right is new.
      const headers = new Headers(init.headers), grant = (await readGrant(MEDIA_SECRET, headers.get(GRANT_HEADER), 0))!;
      headers.set(GRANT_HEADER, await makeGrant(MEDIA_SECRET, { ...grant, until: 4_000_000_000 }));
      // A kept-alive connection would wait on timers that the test holds still.
      headers.set("connection", "close");
      return await real(url.replace(MEDIA_ENV.MEDIA_FILES_URL, app.url), { ...init, headers });
    }
    const content = JSON.stringify({ intent: "skip", ref: null, answerId: null, period: null, title: null, summary: null, points: [], sure: true, ...says });
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] });
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

async function setup() {
  const f = await lineIssueSetup(base, line);
  line.getContent.mockImplementation(async () => photo);
  line.getVideo.mockImplementation(async () => film);
  line.getPreview.mockImplementation(async () => photo);
  line.preparation.mockImplementation(async () => "succeeded");
  const video = (id = "film-1") => f.file(id, "video");
  const kinds = async (ticketId?: Id<"tickets">) =>
    (ticketId ? await f.ticket(ticketId) : await f.opened()).media.map(file => file.type);
  const copies = () => f.t.run(({ db }) => db.query("lineFileCopies").collect());
  const short = () => f.everything().filter(text => text.includes(texts.fileLeftOut));
  /** Ten minutes and more, a minute at a time, as the pauses run. */
  const long = async () => { for (let minute = 0; minute < 12; minute++) await f.wait(MINUTE); };
  return { ...f, video, kinds, copies, short, long };
}
type Fixture = Awaited<ReturnType<typeof setup>>;

/** A new issue from a message with these files. */
async function opened(f: Fixture, ...also: (() => Promise<unknown>)[]) {
  await f.words("the printer stopped");
  for (const send of also.length ? also : [() => f.video()]) await send();
  await f.read();
  return await f.opened();
}
const stored = async (key: string, part: "file" | "small" = "file") => {
  const object = await app.bucket.get(mediaObject(key, part));
  return object && new Uint8Array(await object.arrayBuffer());
};

test("a video goes on a new issue byte for byte, with LINE's small picture", async () => {
  const f = await setup();
  const ticket = await opened(f);
  expect(ticket.media).toMatchObject([{ name: "LINE video 1.mp4", type: "video/mp4", size: film.bytes.length }]);
  expect(Buffer.from((await stored(ticket.media[0].key))!).equals(Buffer.from(film.bytes))).toBe(true);
  const small = await sharp(Buffer.from((await stored(ticket.media[0].key, "small"))!)).metadata();
  expect(Math.min(small.width, small.height)).toBeLessThanOrEqual(320);
  expect(Math.max(small.width, small.height)).toBeLessThanOrEqual(640);
  expect(await f.copies()).toEqual([]);
  expect(f.short()).toEqual([]);
  expect(await f.events(ticket._id)).toContain("media_attached");
});

test("a long video goes in pieces", async () => {
  const f = await setup();
  film = { bytes: mp4(PIECE_BYTES + 1_000), mimeType: "video/mp4" };
  const ticket = await opened(f);
  expect((await stored(ticket.media[0].key))!.length).toBe(film.bytes.length);
});

test.each([
  ["video/quicktime", "LINE video 1.mov", "video/quicktime"],
  ["video/mp4; codecs=avc1", "LINE video 1.mp4", "video/mp4"],
  ["application/octet-stream", "LINE video 1.mp4", "video/mp4"],
])("a video LINE calls %s is kept as %s", async (mimeType, name, type) => {
  const f = await setup();
  film = { bytes: mp4(), mimeType };
  expect((await opened(f)).media).toMatchObject([{ name, type }]);
});

test("a photo and a video go together with words added to an issue", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  says = { intent: "add", ref: "POS-0001" };
  await f.words("here is how it looks POS-1");
  await f.video();
  await f.file("photo-1");
  await f.read();
  const media = (await f.ticket(ticketId)).media;
  // The photo goes first, so it never waits for a video.
  expect(media.map(file => file.type.split("/")[0])).toEqual(["image", "video"]);
  expect(media[1].name).toBe("LINE video 1.mp4");
});

test("a video sent with a reply the bot saves goes on that issue", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  await f.reply(ticketId, "We are looking at it.");
  await f.wait(MINUTE);
  await f.wait();
  says = { intent: "add", ref: "POS-0001", sure: false };
  await f.post({ type: "message", message: { id: "reply-1", type: "text", quotedMessageId: f.latest(), text: "it looks like this" } }, "event-reply-1");
  await f.wait();
  await f.video();
  await f.read();
  expect(await f.kinds(ticketId)).toEqual(["video/mp4"]);
});

test.each(["yes", "no"] as const)("a video with words that wait for a tap goes where %s puts them", async which => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  await f.status(ticketId, "done");
  await f.wait(3 * MINUTE);
  await f.wait();
  says = { intent: "again", ref: "POS-0001" };
  await f.words("the printer stopped again");
  await f.video();
  await f.read();
  expect(line.getVideo).not.toHaveBeenCalled();
  const taps = f.replied().at(-1)![0].taps;
  await f.tap(taps[which === "yes" ? texts.sameYes : texts.sameNo]);
  await f.read();
  const target = which === "yes" ? await f.ticket(ticketId) : await f.opened();
  expect(target.media).toMatchObject([{ type: "video/mp4" }]);
  expect(await f.tickets()).toHaveLength(which === "yes" ? 1 : 2);
});

test("a video LINE is still preparing is asked for again, and holds back neither the issue nor the photo", async () => {
  const f = await setup();
  let ready = false;
  line.preparation.mockImplementation(async () => ready ? "succeeded" : "processing");
  await f.words("the printer stopped");
  await f.video();
  await f.file("photo-1");
  await f.read();
  expect(await f.kinds()).toEqual([expect.stringMatching(/^image\//)]);
  expect(line.getVideo).not.toHaveBeenCalled();
  expect(await f.copies()).toHaveLength(1);
  ready = true;
  await f.wait(MINUTE);
  await f.wait();
  expect((await f.kinds()).at(-1)).toBe("video/mp4");
  expect(await f.copies()).toEqual([]);
  expect((await f.opened()).filesMissed).toBeUndefined();
});

test("an answer of 202 to the video itself is waited out too", async () => {
  const f = await setup();
  line.getVideo.mockRejectedValueOnce(new Error("LINE_CONTENT_PREPARING"));
  await opened(f);
  await f.wait(MINUTE);
  await f.wait();
  expect(await f.kinds()).toEqual(["video/mp4"]);
  expect(line.getVideo).toHaveBeenCalledTimes(2);
});

test("a video LINE does not hand out this time is asked for again", async () => {
  const f = await setup();
  line.getVideo.mockRejectedValueOnce(new Error("LINE_CONTENT_UNAVAILABLE"));
  await opened(f);
  await f.wait(MINUTE);
  await f.wait();
  expect(await f.kinds()).toEqual(["video/mp4"]);
  expect((await f.opened()).filesMissed).toBeUndefined();
  expect(f.short()).toEqual([]);
  expect(line.getVideo).toHaveBeenCalledTimes(2);
});

test("a video LINE never hands out is given up after ten minutes, and said once", async () => {
  const f = await setup();
  line.getVideo.mockRejectedValue(new Error("LINE_CONTENT_UNAVAILABLE"));
  await opened(f);
  await f.long();
  expect(await f.opened()).toMatchObject({ media: [], filesMissed: 1 });
  expect(f.short()).toHaveLength(1);
  expect(await f.copies()).toEqual([]);
  const asked = line.getVideo.mock.calls.length;
  expect(asked).toBeLessThan(25);
  await f.long();
  expect(line.getVideo).toHaveBeenCalledTimes(asked);
});

test("a video that is never ready is given up after ten minutes, and said once", async () => {
  const f = await setup();
  line.preparation.mockImplementation(async () => "processing");
  await opened(f);
  await f.long();
  const ticket = await f.opened();
  expect(ticket).toMatchObject({ media: [], filesMissed: 1 });
  expect(await f.copies()).toEqual([]);
  expect(f.short()).toHaveLength(1);
  const asked = line.preparation.mock.calls.length;
  // Pauses that grow: a handful of questions, not hundreds.
  expect(asked).toBeGreaterThan(5);
  expect(asked).toBeLessThan(25);
  await f.long();
  expect(line.preparation).toHaveBeenCalledTimes(asked);
  expect(line.getVideo).not.toHaveBeenCalled();
});

test.each([
  ["LINE could not prepare it", () => line.preparation.mockImplementation(async () => "failed")],
  ["it is too large", () => line.getVideo.mockRejectedValue(new Error("LINE_CONTENT_TOO_LARGE"))],
  ["it is no video", () => { film = { bytes: new TextEncoder().encode("%PDF-1.4 not a video"), mimeType: "video/mp4" }; }],
  ["it is a kind a Ticket does not take", () => { film = { bytes: mp4(), mimeType: "video/x-msvideo" }; }],
])("a video is left out when %s, and the issue and the photo stay", async (_why, broken) => {
  const f = await setup();
  broken();
  const ticket = await opened(f, () => f.video(), () => f.file("photo-1"));
  expect(ticket.media.map(file => file.type.split("/")[0])).toEqual(["image"]);
  expect(ticket.filesMissed).toBe(1);
  expect(f.short()).toHaveLength(1);
  expect(await f.copies()).toEqual([]);
});

test("one video that fails does not hold back the other", async () => {
  const f = await setup();
  line.getVideo.mockImplementation(async (id: string) => {
    if (id === "film-1") throw new Error("LINE_CONTENT_EXPIRED");
    return film;
  });
  const ticket = await opened(f, () => f.video("film-1"), () => f.video("film-2"));
  expect(ticket.media).toMatchObject([{ type: "video/mp4" }]);
  expect(ticket.filesMissed).toBe(1);
});

test("a video goes on even when LINE has no picture of it", async () => {
  const f = await setup();
  line.getPreview.mockRejectedValue(new Error("LINE_CONTENT_EXPIRED"));
  const ticket = await opened(f);
  expect(ticket.media).toMatchObject([{ type: "video/mp4" }]);
  expect(await stored(ticket.media[0].key, "small")).toBeNull();
  expect(ticket.filesMissed).toBeUndefined();
});

test("a preview that is no picture is not stored", async () => {
  const f = await setup();
  line.getPreview.mockImplementation(async () => ({ bytes: new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'/>"), mimeType: "image/svg+xml" }));
  const ticket = await opened(f);
  expect(ticket.media).toHaveLength(1);
  expect(await stored(ticket.media[0].key, "small")).toBeNull();
});

test("a video unsent before the message is read is never fetched", async () => {
  const f = await setup();
  await f.words("the printer stopped");
  await f.video();
  await f.unsend("film-1");
  await f.read();
  expect((await f.opened()).media).toEqual([]);
  expect((await f.opened()).filesMissed).toBeUndefined();
  expect(line.preparation).not.toHaveBeenCalled();
  expect(line.getVideo).not.toHaveBeenCalled();
});

test("a video unsent while LINE prepares it is not fetched or counted", async () => {
  const f = await setup();
  line.preparation.mockImplementation(async () => "processing");
  await opened(f);
  await f.unsend("film-1");
  await f.wait();
  line.preparation.mockImplementation(async () => "succeeded");
  await f.wait(MINUTE);
  await f.wait();
  expect(line.getVideo).not.toHaveBeenCalled();
  expect((await f.opened()).filesMissed).toBeUndefined();
  expect(await f.copies()).toEqual([]);
});

test("a video unsent while it is on its way does not go on; unsent afterwards it stays, as a photo does", async () => {
  const f = await setup();
  onUpload = () => f.unsend("film-1");
  const ticket = await opened(f);
  expect(ticket.media).toEqual([]);
  expect(ticket.filesMissed).toBeUndefined();

  await f.words("the card reader stopped");
  await f.video("film-2");
  await f.read();
  await f.unsend("film-2");
  await f.wait();
  expect(await f.kinds()).toEqual(["video/mp4"]);
});

test("a video is not fetched for an issue that already has three", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  const media = Array.from({ length: 3 }, (_, n) => ({ key: `full-${n}`, name: `${n}.mp4`, size: 1, type: "video/mp4" }));
  await f.t.run(({ db }) => db.patch(ticketId, { media }));
  says = { intent: "add", ref: "POS-0001" };
  await f.words("one more POS-1");
  await f.video();
  await f.read();
  expect((await f.ticket(ticketId)).media).toHaveLength(3);
  expect((await f.ticket(ticketId)).filesMissed).toBe(1);
  expect(line.preparation).not.toHaveBeenCalled();
  expect(line.getVideo).not.toHaveBeenCalled();
});

test("nothing is fetched once the assistant is switched off", async () => {
  const f = await setup();
  line.preparation.mockImplementation(async () => "processing");
  await opened(f);
  await f.t.mutation(api.line.setAssistantEnabled, { chatId: f.chatId, token: TOKEN.owner, joinedAt: f.joinedAt, enabled: false });
  line.preparation.mockClear();
  await f.wait(MINUTE);
  await f.wait();
  expect(line.preparation).not.toHaveBeenCalled();
  expect((await f.opened()).filesMissed).toBe(1);
});

test("a few words about a video nobody read go to staff and not away", async () => {
  const f = await setup();
  says = { intent: "skip" };
  await f.words("look");
  await f.video();
  await f.read();
  const intake = (await f.t.run(({ db }) => db.query("lineAiIntakes").collect())).at(-1)!;
  expect(intake).toMatchObject({ state: "draft", text: "look", files: [{ messageId: "film-1", type: "video" }] });
  expect(await f.t.run(({ db }) => db.query("lineAiDrafts").collect())).toMatchObject([{ state: "review", warning: "LINE_AI_ATTACHMENT_UNAVAILABLE" }]);
  expect(f.everything().at(-1)).toBe(texts.passed);
});

// What the real adapter makes of LINE's answers.
test("the adapter limits a video, and says when LINE is not ready", async () => {
  const { createLine } = await vi.importActual<typeof import("../../convex/adapters/line")>("../../convex/adapters/line");
  const answers: (() => Response)[] = [];
  const paths: string[] = [];
  const adapter = createLine("synthetic-token", async input => {
    paths.push(new URL(String(input)).pathname);
    return answers.shift()!();
  });
  const limit = 64 * 1024 * 1024;
  answers.push(() => new Response("x", { headers: { "content-length": String(limit + 1) } }));
  await expect(adapter.getVideo("1")).rejects.toThrow("LINE_CONTENT_TOO_LARGE");
  let sent = 0;
  answers.push(() => new Response(new ReadableStream({
    pull(controller) {
      const chunk = new Uint8Array(1024 * 1024);
      sent += chunk.length;
      controller.enqueue(chunk);
    },
  })));
  await expect(adapter.getVideo("1")).rejects.toThrow("LINE_CONTENT_TOO_LARGE");
  expect(sent).toBeLessThan(limit + 3 * 1024 * 1024);
  // A video may be larger than what is held of a photo.
  answers.push(() => new Response(new Uint8Array(9 * 1024 * 1024), { headers: { "content-type": "video/mp4" } }));
  expect((await adapter.getVideo("1")).bytes.length).toBe(9 * 1024 * 1024);
  answers.push(() => new Response(new Uint8Array(9 * 1024 * 1024)));
  await expect(adapter.getContent("1")).rejects.toThrow("LINE_CONTENT_TOO_LARGE");
  answers.push(() => new Response(null, { status: 202 }));
  await expect(adapter.getVideo("1")).rejects.toThrow("LINE_CONTENT_PREPARING");

  for (const [answer, state] of [
    [Response.json({ status: "processing" }), "processing"], [Response.json({ status: "succeeded" }), "succeeded"],
    [Response.json({ status: "failed" }), "failed"], [Response.json({ message: "not found" }, { status: 404 }), "failed"],
    [Response.json({ message: "The content is gone" }, { status: 410 }), "failed"], [new Response("oops", { status: 500 }), "processing"],
  ] as const) {
    answers.push(() => answer);
    expect(await adapter.preparation("1")).toBe(state);
  }
  answers.push(() => new Response("jpeg"));
  await adapter.getPreview("1");
  expect(paths.slice(-2)).toEqual(["/v2/bot/message/1/content/transcoding", "/v2/bot/message/1/content/preview"]);
});
