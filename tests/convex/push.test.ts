// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { addDays, bangkokDay } from "../../shared/planned-day";
import { pushAddressAllowed } from "../../shared/push-endpoint";
import { workingTime } from "../../shared/working-hours";
import { pushPhone } from "../fixtures/push-phone";
import { fixtures, identityTest, whoami } from "./identity-harness";
import { modules } from "./modules";

const HOUR = 3_600_000, MINUTE = 60_000;
/** Friday 20 November 2026 in Bangkok. */
const FRIDAY = bangkokDay(Date.parse("2026-11-20T10:00:00+07:00"));
const at = (day: number, hour: number, minute = 0) => day + hour * HOUR + minute * MINUTE;
const MONDAY = addDays(FRIDAY, 3), TUESDAY = addDays(FRIDAY, 4);

/** What the fake push service was sent, and what it answers next. */
let sent: { endpoint: string; body: Uint8Array; headers: Record<string, string> }[] = [];
let answers: (number | "down")[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(at(FRIDAY, 10));
  const keys = generateVAPIDKeys();
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  vi.stubEnv("WEB_PUSH_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("WEB_PUSH_SUBJECT", "mailto:team@example.test");
  sent = []; answers = [];
  vi.stubGlobal("fetch", vi.fn(async (endpoint: string, init: { body: Uint8Array; headers: Record<string, string> }) => {
    const answer = answers.shift() ?? 201;
    if (answer === "down") throw new TypeError("fetch failed");
    sent.push({ endpoint, body: init.body, headers: init.headers });
    return new Response(null, { status: answer });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  // The seed's own Tickets would be reminded about as ones nobody took.
  await t.run(async ({ db }) => { for (const item of await db.query("tickets").collect()) await db.patch(item._id, { status: "acknowledged" }); });
  vi.setSystemTime(at(FRIDAY, 10));
  const [owner, alice] = seed.sessions;
  const projectId = seed.projects[0].id;
  const fah = await t.mutation(fixtures.staff, { email: "fah@example.test", name: "Fah", role: "staff" });
  await t.run(({ db }) => db.insert("projectIntakeStaff", { projectId, staffId: fah.staffId }));
  const phones: ReturnType<typeof pushPhone>[] = [];
  /** Turns notifications on in one more browser. */
  async function phone(token = fah.session, language: "en" | "th" = "en") {
    const made = pushPhone(`https://fcm.googleapis.com/fcm/send/${phones.length}`);
    phones.push(made);
    await t.mutation(api.push.register, { token, ...made.subscription, label: "Android", language });
    return made;
  }
  let requests = 0;
  const create = async (title = "Printer stops at Baan Suan Clinic") =>
    (await t.mutation(api.tickets.createTextTicket, { token: alice, projectKey: "POS", title, description: "Private words", requestId: `push-${++requests}` })).ticket._id;
  const ticket = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  const assign = async (id: Id<"tickets">, assignee: string | undefined) =>
    await t.mutation(api.ticket_routing.assign, { token: owner, ticketId: id, expectedVersion: (await ticket(id)).version, assignee, held: false });
  const say = async (id: Id<"tickets">, body: string) => await t.mutation(api.conversations.send, { token: alice, id, body, requestId: `say-${++requests}` });
  /** Lets every wait and every send run out. */
  const settle = async () => { await t.finishAllScheduledFunctions(vi.runAllTimers); };
  const got = (to: ReturnType<typeof pushPhone>) => sent.filter(item => item.endpoint === to.subscription.endpoint).map(item => to.read(item.body));
  const remind = async (when: number) => { vi.setSystemTime(when); await t.mutation(internal.planned.remind, {}); await settle(); };
  const morning = async (when: number) => { vi.setSystemTime(when); await t.mutation(internal.push.morning, {}); await settle(); };
  const state = async (token = fah.session, endpoint?: string) => await t.query(api.push.state, { token, endpoint });
  return { t, owner, alice, fah, projectId, phone, create, ticket, assign, say, settle, got, remind, morning, state };
}

const reference = async (f: Awaited<ReturnType<typeof setup>>, id: Id<"tickets">) => {
  const { projectKey, ticketNumber } = await f.ticket(id);
  return `${projectKey}-${String(ticketNumber).padStart(4, "0")}`;
};

test("a new Ticket, an assignment, a reply and a reminder each reach the phone, in its language", async () => {
  const f = await setup(), phone = await f.phone();
  const id = await f.create();
  await f.settle();
  const ref = await reference(f, id);
  expect(f.got(phone)).toMatchObject([{ title: `${ref} · Printer stops at Baan Suan Clinic`, body: "New Ticket", url: `/staff?project=POS&ticket=${id}` }]);
  await f.assign(id, f.fah.staffId);
  await f.settle();
  await f.say(id, "The customer's own words stay in the app");
  await f.settle();
  await f.t.mutation(api.tickets.updatePlannedFor, { token: f.owner, id, plannedFor: TUESDAY, expectedVersion: (await f.ticket(id)).version });
  await f.remind(at(MONDAY, 10));
  expect(f.got(phone).map(item => item.body)).toEqual(["New Ticket", "Assigned to you", "New reply", "Due next workday"]);
  expect(JSON.stringify(f.got(phone))).not.toContain("own words");
  const [first] = sent;
  expect(first.headers.Authorization).toMatch(/^vapid t=/);
  expect(first.headers["Content-Encoding"]).toBe("aes128gcm");
  // Kept for a phone that is off until 21:00 at most.
  expect(Number(first.headers.TTL)).toBeLessThanOrEqual(11 * 3600);
  // Another browser of the same person, in Thai.
  const thai = await f.phone(f.fah.session, "th");
  await f.say(id, "Again");
  await f.settle();
  expect(f.got(thai).map(item => item.body)).toEqual(["มีข้อความใหม่"]);
  expect(f.got(phone)).toHaveLength(5);
});

test("a category that is off sends nothing, also when it was turned off while the push waited", async () => {
  const f = await setup(), phone = await f.phone();
  await f.t.mutation(api.staff_inbox.setPreference, { token: f.fah.session, projectId: f.projectId, category: "intake", enabled: false });
  const id = await f.create();
  await f.settle();
  expect(sent).toEqual([]);
  await f.assign(id, f.fah.staffId);
  await f.t.mutation(api.staff_inbox.setPreference, { token: f.fah.session, projectId: f.projectId, category: "assignment", enabled: false });
  await f.settle();
  expect(f.got(phone)).toEqual([]);
});

test("undo inside the waiting time sends nothing, and neither does a row already read", async () => {
  const f = await setup(), phone = await f.phone();
  await f.t.mutation(api.staff_inbox.setPreference, { token: f.fah.session, projectId: f.projectId, category: "intake", enabled: false });
  const id = await f.create();
  const { eventId } = await f.assign(id, f.fah.staffId) as { eventId: Id<"ticketAssignmentEvents"> };
  await f.t.mutation(api.ticket_routing.undoAssign, { token: f.owner, eventId });
  await f.settle();
  expect(sent).toEqual([]);
  await f.assign(id, f.fah.staffId);
  await f.settle();
  await f.say(id, "Read before it is pushed");
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: f.fah.session, ticketId: id });
  await f.settle();
  expect(f.got(phone).map(item => item.body)).toEqual(["Assigned to you"]);
});

test("two devices get one each; a removed one gets nothing from that moment", async () => {
  const f = await setup(), first = await f.phone(), second = await f.phone();
  const [device] = (await f.state(f.fah.session, second.subscription.endpoint))!.devices.filter(item => item.current);
  const id = await f.create();
  await f.settle();
  expect([f.got(first).length, f.got(second).length]).toEqual([1, 1]);
  await f.assign(id, f.fah.staffId);
  await f.t.mutation(api.push.remove, { token: f.fah.session, id: device.id });
  await f.settle();
  expect([f.got(first).length, f.got(second).length]).toEqual([2, 1]);
  // Nobody removes another person's device.
  const [mine] = (await f.state())!.devices;
  await f.t.mutation(api.push.remove, { token: f.owner, id: mine.id });
  expect((await f.state())!.devices).toHaveLength(1);
});

test("an ended sign-in or being disabled ends it at once, and signing in again does not bring it back by itself", async () => {
  const f = await setup(), phone = await f.phone();
  const id = await f.create();
  const admissionId = (await whoami(f.t, f.fah.session)).admissionId;
  await f.t.run(({ db }) => db.patch(admissionId, { revokedAt: Date.now() }));
  await f.settle();
  expect(sent).toEqual([]);
  const again = await f.t.mutation(fixtures.session, { staffId: f.fah.staffId });
  expect((await f.state(again))!.devices).toMatchObject([{ live: false }]);
  expect(await f.t.mutation(api.push.renew, { token: again, endpoint: phone.subscription.endpoint, language: "en" })).toBe(false);
  expect((await f.state(again))!.devices).toEqual([]);
  // Turned on again, then the person is disabled while a push waits.
  const next = await f.phone(again);
  await f.say(id, "While still here");
  await f.t.run(({ db }) => db.patch(f.fah.staffId, { status: "disabled" }));
  await f.settle();
  expect(f.got(next)).toEqual([]);
});

test("a sign-in that ran out sends nothing until the same person signs in again in that browser", async () => {
  const f = await setup(), phone = await f.phone();
  vi.setSystemTime(at(FRIDAY + 31 * 24 * HOUR, 10));
  const id = await f.create();
  await f.settle();
  expect(sent).toEqual([]);
  const again = await f.t.mutation(fixtures.session, { staffId: f.fah.staffId });
  expect(await f.t.mutation(api.push.renew, { token: again, endpoint: phone.subscription.endpoint, language: "en" })).toBe(true);
  await f.say(id, "Back again");
  await f.settle();
  expect(f.got(phone).map(item => item.body)).toEqual(["New reply"]);
});

test("the next person on the same browser ends the first person's notifications, and only they can", async () => {
  const f = await setup(), phone = await f.phone();
  const renew = (token: string, endpoint: string) => f.t.mutation(api.push.renew, { token, endpoint, language: "en" });
  // A guess at an address removes nothing, and a customer cannot ask at all.
  expect(await renew(f.owner, `${phone.subscription.endpoint}x`)).toBe(false);
  await expect(renew(f.alice, phone.subscription.endpoint)).rejects.toThrow();
  expect((await f.state())!.devices).toHaveLength(1);
  // Somebody else loads the workspace in this browser.
  expect(await renew(f.owner, phone.subscription.endpoint)).toBe(false);
  expect((await f.state())!.devices).toEqual([]);
  await f.create();
  await f.settle();
  expect(f.got(phone)).toEqual([]);
});

test("a sign-in that was ended does not come back once it is also old", async () => {
  const f = await setup(), ended = await f.phone();
  const { admissionId } = await whoami(f.t, f.fah.session);
  await f.t.run(({ db }) => db.patch(admissionId, { revokedAt: Date.now() }));
  vi.setSystemTime(at(FRIDAY + 31 * 24 * HOUR, 10));
  const again = await f.t.mutation(fixtures.session, { staffId: f.fah.staffId });
  expect(await f.t.mutation(api.push.renew, { token: again, endpoint: ended.subscription.endpoint, language: "en" })).toBe(false);
  expect((await f.state(again))!.devices).toEqual([]);
  // The same when the person was disabled and let in again since.
  const before = await f.phone(again);
  await f.t.run(async ({ db }) => db.patch(f.fah.staffId, { generation: ((await db.get(f.fah.staffId))!.generation ?? 0) + 1 }));
  vi.setSystemTime(at(FRIDAY + 62 * 24 * HOUR, 10));
  const later = await f.t.mutation(fixtures.session, { staffId: f.fah.staffId });
  expect(await f.t.mutation(api.push.renew, { token: later, endpoint: before.subscription.endpoint, language: "en" })).toBe(false);
});

test("a person has ten devices; the eleventh takes the place of the oldest", async () => {
  const f = await setup();
  const phones = [];
  for (let n = 0; n < 11; n++) {
    vi.setSystemTime(at(FRIDAY, 10, n));
    phones.push(await f.phone());
    expect((await f.state())!.devices).toHaveLength(Math.min(n + 1, 10));
  }
  expect((await f.state(f.fah.session, phones[0].subscription.endpoint))!.devices.some(item => item.current)).toBe(false);
  expect((await f.state(f.fah.session, phones[1].subscription.endpoint))!.devices.some(item => item.current)).toBe(true);
});

test("a push that fails just before the night goes at 8:00, once", async () => {
  const f = await setup(), phone = await f.phone();
  answers = ["down"];
  vi.setSystemTime(at(FRIDAY, 20, 59) + 40_000);
  await f.create();
  await f.settle();
  expect(f.got(phone)).toHaveLength(1);
  // The retry waited for the morning, and the morning run does not add a second one.
  expect(Date.now()).toBeGreaterThanOrEqual(at(FRIDAY + 24 * HOUR, 8));
  await f.morning(at(FRIDAY + 24 * HOUR, 8, 5));
  expect(f.got(phone)).toHaveLength(1);
});

test("a push that runs late, into the night, goes at 8:00 too", async () => {
  const f = await setup(), phone = await f.phone();
  const id = await f.create();
  await f.settle();
  sent = [];
  // The row is made by day; the job that would push it gets its turn at night.
  await f.assign(id, f.fah.staffId);
  vi.setSystemTime(at(FRIDAY, 22));
  await f.settle();
  expect(f.got(phone).map(item => item.body)).toEqual(["Assigned to you"]);
  expect(Date.now()).toBeGreaterThanOrEqual(at(FRIDAY + 24 * HOUR, 8));
});

test("a Restricted Ticket shows its reference and nothing else; an archived one nothing at all", async () => {
  const f = await setup(), phone = await f.phone();
  const id = await f.create("Secret matter");
  await f.t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: false } }));
  await f.settle();
  expect(f.got(phone)).toMatchObject([{ title: await reference(f, id), body: "" }]);
  const other = await f.create("Archived before the push");
  await f.t.mutation(api.tickets.archiveTicket, { token: f.owner, id: other, expectedVersion: (await f.ticket(other)).version });
  await f.settle();
  expect(sent).toHaveLength(1);
});

test("nothing is pushed at night; at 8:00 what still matters goes, one for each Ticket", async () => {
  const f = await setup(), phone = await f.phone();
  const [read, still] = [await f.create("Read in the night"), await f.create("Still waiting")];
  await f.assign(read, f.fah.staffId);
  await f.assign(still, f.fah.staffId);
  await f.settle();
  sent = [];
  vi.setSystemTime(at(FRIDAY, 22));
  await f.say(read, "At night");
  await f.say(still, "First");
  await f.settle();
  vi.setSystemTime(at(FRIDAY, 23));
  await f.say(still, "Second");
  await f.settle();
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: f.fah.session, ticketId: read });
  expect(sent).toEqual([]);
  // Too early: nothing moves before 8:00.
  await f.morning(at(FRIDAY + 24 * HOUR, 7, 59));
  expect(sent).toEqual([]);
  await f.morning(at(FRIDAY + 24 * HOUR, 8));
  expect(f.got(phone)).toMatchObject([{ title: `${await reference(f, still)} · Still waiting`, body: "New reply" }]);
});

test("a push service that is down is tried again with the same tag; a gone address is deleted", async () => {
  const f = await setup(), phone = await f.phone();
  answers = ["down", 503];
  await f.create();
  await f.settle();
  expect(f.got(phone)).toHaveLength(2);
  expect(new Set(f.got(phone).map(item => item.tag)).size).toBe(1);
  answers = [410];
  await f.create("Another");
  await f.settle();
  expect((await f.state())!.devices).toEqual([]);
  sent = [];
  await f.create("Nobody to tell");
  await f.settle();
  expect(sent).toEqual([]);
});

test("without all three keys there is no switch and nothing is sent", async () => {
  const f = await setup();
  await f.phone();
  vi.stubEnv("WEB_PUSH_SUBJECT", "");
  expect(await f.state()).toBeNull();
  await f.create();
  await f.settle();
  expect(sent).toEqual([]);
});

test("only a known push service is accepted as an address", async () => {
  const f = await setup();
  const made = pushPhone("https://internal.example.test/hook");
  await expect(f.t.mutation(api.push.register, { token: f.fah.session, ...made.subscription, label: "x", language: "en" })).rejects.toThrow("INVALID_INPUT");
  await expect(f.t.mutation(api.push.register, { token: f.alice, ...made.subscription, label: "x", language: "en" })).rejects.toThrow();
  for (const good of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/a", "https://updates.push.services.mozilla.com/a", "https://wns2-par02p.notify.windows.com/w/?token=a"]) {
    expect(pushAddressAllowed(good, false), good).toBe(true);
  }
  for (const bad of ["http://fcm.googleapis.com/a", "https://evilpush.apple.com.example.test/a", "https://fcm.googleapis.com:8443/a", "http://127.0.0.1:9/a", "nonsense"]) {
    expect(pushAddressAllowed(bad, false), bad).toBe(false);
  }
});

test("working time is Monday to Friday, 9 to 18, in Bangkok", () => {
  expect(workingTime(at(FRIDAY, 17), at(MONDAY, 10))).toBe(2 * HOUR);
  expect(workingTime(at(FRIDAY, 20), at(MONDAY, 9))).toBe(0);
  expect(workingTime(at(MONDAY, 8), at(TUESDAY, 9))).toBe(9 * HOUR);
});

test("a Ticket nobody takes: the intake team again after 2 working hours, the Owners after a working day, once each", async () => {
  const f = await setup(), phone = await f.phone(), boss = await f.phone(f.owner);
  const nudges = async (token: string) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts: { numItems: 50, cursor: null } }))
    .page.filter(item => item.kind === "untaken" || item.kind === "untaken_owner");
  vi.setSystemTime(at(FRIDAY, 17));
  const id = await f.create();
  await f.settle();
  await f.remind(at(FRIDAY, 18));
  await f.remind(at(MONDAY, 9));
  expect(await nudges(f.fah.session)).toEqual([]);
  await f.remind(at(MONDAY, 10));
  await f.remind(at(MONDAY, 11));
  expect(await nudges(f.fah.session)).toMatchObject([{ kind: "untaken", ticketId: id }]);
  expect(await nudges(f.owner)).toEqual([]);
  // Nine working hours since it came in: one on Friday, eight by Monday 17:00.
  await f.remind(at(MONDAY, 16));
  expect(await nudges(f.owner)).toEqual([]);
  await f.remind(at(MONDAY, 17));
  await f.remind(at(TUESDAY, 9));
  expect(await nudges(f.owner)).toMatchObject([{ kind: "untaken_owner", ticketId: id }]);
  expect(f.got(phone).map(item => item.body)).toEqual(["New Ticket", "Nobody has taken this"]);
  expect(f.got(boss).map(item => item.body)).toEqual(["Nobody has taken this"]);
  // Taking it ends both.
  await f.assign(id, f.fah.staffId);
  expect(await nudges(f.owner)).toEqual([]);
  expect(await nudges(f.fah.session)).toEqual([]);
});

test("no reminder once the status changed, after the person's reminders are off, or for an archived Ticket; a Restricted one is reminded", async () => {
  const f = await setup();
  const [moved, archived, restricted] = [await f.create("Moved"), await f.create("Archived"), await f.create("Restricted")];
  await f.t.run(({ db }) => db.patch(restricted, { routingClassification: { restricted: true, reviewed: false } }));
  await f.t.mutation(api.tickets.updateTicketStatus, { token: f.owner, id: moved, status: "acknowledged", expectedVersion: (await f.ticket(moved)).version });
  await f.t.mutation(api.tickets.archiveTicket, { token: f.owner, id: archived, expectedVersion: (await f.ticket(archived)).version });
  await f.remind(at(MONDAY, 12));
  const rows = async () => (await f.t.run(({ db }) => db.query("staffInbox").collect())).filter(item => item.kind === "untaken");
  expect((await rows()).map(item => item.ticketId)).toEqual([restricted]);
  await f.t.mutation(api.staff_inbox.setPreference, { token: f.fah.session, projectId: f.projectId, category: "nudge", enabled: false });
  await f.create("Reminders are off");
  await f.remind(at(TUESDAY, 12));
  expect(await rows()).toHaveLength(1);
});

test("being named in a team note is one push, with none of the note's words", async () => {
  const f = await setup(), phone = await f.phone();
  const id = await f.create();
  await f.settle();
  sent = [];
  const { id: noteId } = await f.t.mutation(api.ticket_notes.add, { token: f.owner, ticketId: id, body: "@Fah the door code is Zebrawood", requestId: "push-note" });
  await f.settle();
  const [push, ...more] = f.got(phone);
  expect(more).toEqual([]);
  expect(push).toMatchObject({ body: "You were named in a team note", title: `${await reference(f, id)} · Printer stops at Baan Suan Clinic`, url: `/staff?project=POS&ticket=${id}&note=${noteId}` });
  expect(JSON.stringify(push)).not.toContain("Zebrawood");
});

test("the reminder about Tickets nobody took reads every page from the same moment, or the server refuses the next one", async () => {
  const f = await setup(), id = await f.create();
  const { _id: _, _creationTime: __, ...row } = await f.ticket(id);
  await f.t.run(async ({ db }) => { for (let index = 0; index < 100; index++) await db.insert("tickets", { ...row, ticketNumber: 1_000 + index }); });
  const when = at(FRIDAY, 13);
  vi.setSystemTime(when);
  await f.t.mutation(internal.planned.remind, { step: "untaken" });
  const next = (await f.t.run(({ db }) => db.system.query("_scheduled_functions").collect())).filter(job => job.name.includes("planned") && job.state.kind === "pending");
  expect(next.map(job => job.args[0])).toMatchObject([{ step: "untaken", at: when, cursor: expect.any(String) }]);
  await f.settle();
  expect((await f.t.run(({ db }) => db.query("tickets").collect())).filter(item => item.status === "new" && !item.nudged?.untaken)).toEqual([]);
});
