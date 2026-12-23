/**
 * Track Trace's own screens with sample data: sign-in, sample Tickets, sample photos
 * and a network that only reaches this computer. `page check` and the flow recorder
 * (`scripts/ux-audit/record.mjs`) both use it. It writes only to the disposable
 * backend of one checkout.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { anyApi as api, type FunctionReference } from "convex/server";
import type { BrowserContext } from "playwright";
import { pageFormData } from "../../shared/ticket-pages";
import { parsePlanFile } from "../../shared/ticket-steps";
import type { PageLanguage } from "../../shared/page-templates/types";
import { TicketCliError, EXIT } from "../ticket/errors";
import { loadPorts } from "../worktree-ports.mjs";
import type { PageStage } from "./stage-file";

export const STAGE_STAFF = { email: "owner@local.test" }, STAGE_CUSTOMER = { username: "alice" };
export type StageSession = { token: string; refresh: string };
type Args = Record<string, unknown> & { token?: string };
type Row = { _id: string; projectKey: string; ticketNumber: number; version: number; status: string; createdAt: number; lifecycle?: string };
type Status = "new" | "in_progress" | "waiting" | "done";
type UploadFile = { name: string; size: number; type: string };

/** The sample photos by the name a screen shows for them. */
const PHOTOS = { "error-screen.png": "screen", "counter.png": "counter", "extra.png": "slip", "screen.png": "screen", "slip.png": "slip" } as const;
const SETUP = "Stop `pnpm dev`, run `pnpm agent:setup` once, then start it again.";
/** The key of the sample Project. */
const SHOP = "SHOP";
export const samplePhoto = (root: string, name: string) => readFileSync(join(root, "scripts/pages/samples", `${name}.png`));

export function trackTraceStage(root: string) {
  const ports = loadPorts(root);
  const baseURL = `http://127.0.0.1:${ports.VITE_PORT}`, convexURL = `http://127.0.0.1:${ports.CONVEX_CLOUD_PORT}`;
  const client = (token?: string) => {
    const local = new ConvexHttpClient(convexURL, { logger: false });
    if (token) local.setAuth(token);
    return local;
  };
  const convex = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- `anyApi` has no types to give back.
    query: (fn: unknown, { token, ...args }: Args): Promise<any> => client(token).query(fn as FunctionReference<"query">, args),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mutation: (fn: unknown, { token, ...args }: Args): Promise<any> => client(token).mutation(fn as FunctionReference<"mutation">, args).catch((error: Error) => {
      if (error.message.includes("UPLOAD_CALLBACK_NOT_CONFIGURED")) throw new Error(`This checkout has no sample data yet. ${SETUP}`);
      throw error;
    }),
  };
  const authSuffix = convexURL.replace(/[^a-zA-Z0-9]/g, "");
  const photos: Record<string, Buffer> = Object.fromEntries(Object.entries(PHOTOS).map(([name, file]) => [name, samplePhoto(root, file)]));

  async function signIn(identity: Args): Promise<StageSession> {
    const result = await convex.mutation(api.auth.signInLocalFixture, identity).catch((error: Error) => {
      throw new Error(`Local fixture sign-in failed. ${SETUP} ${error.message.split("\n")[0].slice(0, 160)}`);
    }) as { status: string; tokens: { accessToken: string; refreshToken: string } };
    if (result.status !== "complete") throw new Error("Local fixture sign-in did not finish");
    return { token: result.tokens.accessToken, refresh: result.tokens.refreshToken };
  }

  /** Signed in before the first page opens. The staff workspace gets the staff session. */
  async function useSessions(context: BrowserContext, sessions: { staff?: StageSession; customer?: StageSession }) {
    await context.addInitScript(({ sessions, authSuffix, baseURL }) => {
      if (location.origin !== baseURL || sessionStorage.getItem("stage-session")) return;
      const session = location.pathname.startsWith("/staff") ? sessions.staff ?? sessions.customer : sessions.customer ?? sessions.staff;
      if (!session) return;
      sessionStorage.setItem(`__convexAuthJWT_${authSuffix}`, session.token);
      sessionStorage.setItem(`__convexAuthRefreshToken_${authSuffix}`, session.refresh);
      sessionStorage.setItem("stage-session", "1");
    }, { sessions, authSuffix, baseURL });
  }
  async function useLanguage(context: BrowserContext, language: PageLanguage) {
    await context.addInitScript(({ language, baseURL }) => {
      if (location.origin === baseURL) localStorage.setItem("ease-pos-tracking-language", language);
    }, { language, baseURL });
  }

  /**
   * Nothing leaves this computer. With `uploads`, a photo sent from the screen is
   * recorded like a real one, but its file stays here.
   */
  async function network(context: BrowserContext, { uploads }: { uploads: boolean }) {
    const allowed = Object.values(ports).map(String);
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.hostname === "fixture.invalid") {
        const photo = photos[url.pathname.slice(1)];
        return photo ? route.fulfill({ contentType: "image/png", body: photo }) : route.abort();
      }
      if (/^\/api\/uploadthing/.test(url.pathname)) return route.abort();
      if (url.hostname === "127.0.0.1" && allowed.includes(url.port)) return route.continue();
      if (["data:", "blob:"].includes(url.protocol)) return route.continue();
      return route.abort();
    });
    await context.routeWebSocket("**/*", socket => {
      const url = new URL(socket.url());
      if (url.hostname !== "127.0.0.1" || url.port !== String(ports.CONVEX_CLOUD_PORT)) {
        void socket.close();
        return;
      }
      const server = socket.connectToServer();
      if (!uploads || !url.pathname.endsWith("/sync")) return;
      const intents = new Map<unknown, UploadFile[]>();
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw)) as { type: string; udfPath?: string; requestId?: unknown; args: { files?: UploadFile[] }[] };
        if (message.type === "Mutation" && message.udfPath === "uploads:createUploadIntent") intents.set(message.requestId, message.args[0].files ?? []);
        server.send(raw);
      });
      let incoming = Promise.resolve();
      server.onMessage(raw => {
        incoming = incoming.then(async () => {
          const message = JSON.parse(String(raw)) as { type: string; requestId?: unknown; success?: boolean; result: { ticketId?: string; intentId: string; secret: string } };
          const files = message.type === "MutationResponse" && intents.get(message.requestId);
          if (!message.success || !files || message.result.ticketId) return socket.send(raw);
          intents.delete(message.requestId);
          const uploadedFiles = [];
          for (const file of files) uploadedFiles.push(await recordPhoto(message.result, file));
          socket.send(JSON.stringify({ ...message, result: { ...message.result, uploadedFiles } }));
        }).catch((error: Error) => {
          console.error("Fixture callback:", error.message);
          void socket.close();
        });
      });
    });
  }
  async function recordPhoto(intent: { intentId: string; secret: string }, file: UploadFile) {
    const recorded = { ...file, key: `page-stage-${crypto.randomUUID()}`, url: `https://fixture.invalid/${file.name}` };
    await convex.mutation(api.uploads.recordUploadedFile, { callbackToken: "local-only-callback-fixture", intentId: intent.intentId, secret: intent.secret, file: recorded });
    return recorded;
  }

  const referenceOf = (row: Row) => `${row.projectKey}-${String(row.ticketNumber).padStart(4, "0")}`;
  const readTicket = (token: string, id: string) => convex.query(api.tickets.getTicket, { token, id }) as Promise<Row | null>;
  async function posProject(token: string) {
    const projects = await convex.query(api.projects.listProjects, { token }) as { _id: string; key: string }[];
    const project = projects.find(item => item.key === "POS");
    if (!project) throw new Error("Seed POS fixtures first (docs/ux/flow-audit.md)");
    return project._id;
  }

  /** A Project with only a few Tickets, so its lists look like a real shop's. */
  async function sampleShop(staff: StageSession, customer: StageSession) {
    const projects = await convex.query(api.projects.listProjects, { token: staff.token }) as { _id: string; key: string }[];
    const known = projects.find(item => item.key === SHOP);
    // The browser tests take the sample customer out again, because they count Projects.
    if (known && (await convex.query(api.projects.listProjects, { token: customer.token }) as { key: string }[]).some(item => item.key === SHOP)) return known._id;
    const { _id } = known ?? await convex.mutation(api.projects.createProject, { token: staff.token, name: "ร้านตัวอย่าง", key: SHOP }) as { _id: string };
    const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staff.token, projectId: _id, eligibilityConfirmed: true }) as { secret: string };
    await convex.mutation(api.identity.joinWithInvitation, { token: customer.token, invitation: invite.secret });
    return _id;
  }

  async function newStaffTicket(staff: StageSession, title: string, description = "The register disconnects from the printer after each restart.", projectKey = "POS") {
    const { ticket } = await convex.mutation(api.tickets.createTextTicket, { token: staff.token, projectKey, title, description, requestId: crypto.randomUUID() }) as { ticket: Row };
    return (await readTicket(staff.token, ticket._id))!;
  }

  type CustomerTicket = { projectId: string; title: string; description: string; status: Status; photo?: { name: keyof typeof PHOTOS; note: string; x: number; y: number } };
  async function newCustomerTicket({ staff, customer }: { staff: StageSession; customer: StageSession }, { projectId, title, description, status, photo }: CustomerTicket) {
    const requestId = crypto.randomUUID();
    const files = photo ? [{ name: photo.name, size: photos[photo.name].length, type: "image/png" }] : [];
    const intent = await convex.mutation(api.uploads.createUploadIntent, { token: customer.token, idempotencyKey: requestId, files }) as { intentId: string; secret: string };
    const media = [];
    for (const file of files) media.push(await recordPhoto(intent, file));
    const id = await convex.mutation(api.tickets.createTicket, {
      token: customer.token, projectId, title, description, media: media.map(({ key, url, name, type, size }) => ({ key, url, name, type, size })),
      annotations: photo ? [{ mediaIndex: 0, kind: "point", x: photo.x, y: photo.y, text: photo.note }] : [],
      requestId, uploadIntentId: intent.intentId, uploadIntentSecret: intent.secret,
    }) as string;
    const row = (await readTicket(staff.token, id))!;
    if (status !== "new") await convex.mutation(api.tickets.updateTicketStatus, { token: staff.token, id: row._id, status, expectedVersion: row.version });
    return (await readTicket(staff.token, id))!;
  }

  const planSteps = (staff: StageSession, ticket: Row) => convex.mutation(api.steps.savePlan, { token: staff.token, ticket: referenceOf(ticket),
    ...parsePlanFile({ screens: { parts: { Receipt: ["Design"], "Split bill": [] } }, server: { parts: ["Tax totals"] } }) });

  /** What an agent sends with `./ticket steps`: progress, a question, and a page to check. */
  async function agentWorks(staff: StageSession, ticket: Row) {
    const send = (target: string, state: string, more: object = {}) => convex.mutation(api.steps.update, { token: staff.token, ticket: referenceOf(ticket), updates: [{ target, state }], ...more });
    const html = `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;font:15px/1.5 system-ui;background:#eef1f5;color:#1c2430}main{max-width:320px;margin:20px auto;background:#fff;border-radius:12px;padding:20px}p{display:flex;justify-content:space-between;margin:0;padding:6px 8px}#total{font-size:24px;font-weight:700}</style>
    <main><p>Pad thai<span>80</span></p><p>Iced tea<span>35</span></p><p id="tax">Tax 7%<span>8.05</span></p><p id="total">Total<span>123.05</span></p></main>`;
    const response = await fetch(`http://127.0.0.1:${ports.CONVEX_SITE_PORT}/v1/tickets/${referenceOf(ticket)}/pages`, { method: "POST", body: pageFormData("receipt.html", [{ path: "receipt.html", blob: new Blob([html]) }]),
      headers: { Authorization: `Bearer ${staff.token}`, "Idempotency-Key": crypto.randomUUID(), "X-Ticket-Image-Policy": "v1", "X-Ticket-Page-Audience": "staff" } });
    const { pageId } = await response.json() as { pageId?: string };
    if (!pageId) throw new Error("The step page was not saved");
    const spot = (name: string) => ({ kind: "page", pageId, path: "receipt.html", spot: name });
    await send("screens.design", "done");
    await send("receipt.build", "done");
    await send("receipt.test", "check", { say: "Each guest gets their own total and tax.", links: [spot("total"), spot("tax")] });
    await send("tax-totals.build", "stuck", { question: "Is tax already inside the price?", choices: ["Inside", "On top"] });
  }

  async function approvedPlan(staff: StageSession, ticket: Row) {
    await planSteps(staff, ticket);
    const { revision } = await convex.query(api.steps.forTicket, { token: staff.token, id: ticket._id }) as { revision: number };
    await convex.mutation(api.steps.approve, { token: staff.token, id: ticket._id, revision });
  }

  // Prepared screens.

  type Both = Record<PageLanguage, string>;
  const SCENE_WORDS = {
    printer: { th: "เครื่องพิมพ์ใบเสร็จไม่ทำงาน", en: "The receipt printer stopped" },
    printerMore: { th: "กดพิมพ์แล้วไม่มีใบเสร็จออกมา ตั้งแต่เปิดร้านเช้านี้", en: "Nothing prints since we opened this morning." },
    fixed: { th: "ปุ่มชำระเงินกดไม่ได้", en: "The Pay button did not work" },
    fixedMore: { th: "กดปุ่มชำระเงินแล้วหน้าจอค้าง", en: "The screen froze after pressing Pay." },
    photo: { th: "หน้าจอขึ้นข้อความผิดพลาด", en: "The screen shows an error" },
    photoMore: { th: "ขึ้นข้อความตามรูป [1] ตอนกดพิมพ์", en: "It shows the message in note [1] when we print." },
    photoNote: { th: "ข้อความขึ้นตรงนี้", en: "The message is here" },
    split: { th: "แยกบิลตามคน", en: "Split the bill per guest" },
    splitMore: { th: "ลูกค้าโต๊ะเดียวกันขอจ่ายแยกกัน", en: "Guests at one table want to pay on their own." },
    ask: { th: "เครื่องพิมพ์", en: "The printer" },
    askWhich: { th: "ใช้เครื่องพิมพ์รุ่นไหน", en: "Which printer do you use?" },
    askWhen: { th: "เริ่มเป็นเมื่อไร", en: "When did it start?" },
    today: { th: "วันนี้", en: "Today" }, week: { th: "ภายในสัปดาห์นี้", en: "This week" },
  } satisfies Record<string, Both>;
  type Scene = { person: "customer" | "staff"; make: (sessions: { staff: StageSession; customer: StageSession }, say: (key: keyof typeof SCENE_WORDS) => string, projectId: string) => Promise<Row> };
  const asked: Scene["make"] = async (sessions, say, projectId) => {
      const ticket = await newCustomerTicket(sessions, { projectId, title: say("printer"), description: say("printerMore"), status: "in_progress" });
      const draft = await convex.mutation(api.asks.saveDraft, { token: sessions.staff.token, ticketId: ticket._id, title: say("ask"), neededBy: Date.now() + 86_400_000, requestId: crypto.randomUUID(), questions: [
        { id: "q1", prompt: say("askWhich"), answer: "one", required: true, options: [{ id: "o1", label: "Epson TM-T82" }, { id: "o2", label: "Star TSP143" }] },
        { id: "q2", prompt: say("askWhen"), answer: "one", required: true, options: [{ id: "o1", label: say("today") }, { id: "o2", label: say("week") }] },
      ] }) as { id: string; revision: number };
      await convex.mutation(api.asks.send, { token: sessions.staff.token, id: draft.id, expectedRevision: draft.revision });
      return (await readTicket(sessions.staff.token, ticket._id))!;
  };
  const SCENES: Record<string, Scene> = {
    "question-waiting": { person: "customer", make: asked },
    resolved: { person: "customer", make: (sessions, say, projectId) => newCustomerTicket(sessions, { projectId, title: say("fixed"), description: say("fixedMore"), status: "done" }) },
    // Fixed, and the customer said yes. Only now they can say that it happened again.
    confirmed: { person: "customer", make: async (sessions, say, projectId) => {
      const { _id, version } = await SCENES.resolved.make(sessions, say, projectId);
      await convex.mutation(api.asks.confirmFixed, { token: sessions.customer.token, ticketId: _id, fixed: true, expectedVersion: version });
      return (await readTicket(sessions.staff.token, _id))!;
    } },
    "with-photos": { person: "customer", make: (sessions, say, projectId) => newCustomerTicket(sessions, {
      projectId, title: say("photo"), description: say("photoMore"), status: "new", photo: { name: "screen.png", note: say("photoNote"), x: 0.5, y: 0.45 } }) },
    "ticket-new": { person: "staff", make: (sessions, say, projectId) => newCustomerTicket(sessions, { projectId, title: say("printer"), description: say("printerMore"), status: "new" }) },
    "ticket-answered": { person: "staff", make: async (sessions, say, projectId) => {
      const ticket = await asked(sessions, say, projectId);
      const [{ id }] = await convex.query(api.asks.forTicket, { token: sessions.customer.token, ticketId: ticket._id }) as { id: string }[];
      await convex.mutation(api.asks.answer, { token: sessions.customer.token, id, requestId: crypto.randomUUID(), answers: [{ questionId: "q1", choices: ["o1"] }, { questionId: "q2", choices: ["o1"] }] });
      return (await readTicket(sessions.staff.token, ticket._id))!;
    } },
    "ticket-plan": { person: "staff", make: async (sessions, say) => {
      const ticket = await newStaffTicket(sessions.staff, say("split"), say("splitMore"), SHOP);
      await planSteps(sessions.staff, ticket);
      return (await readTicket(sessions.staff.token, ticket._id))!;
    } },
    "ticket-steps": { person: "staff", make: async (sessions, say) => {
      const ticket = await newStaffTicket(sessions.staff, say("split"), say("splitMore"), SHOP);
      await approvedPlan(sessions.staff, ticket);
      await agentWorks(sessions.staff, ticket);
      return (await readTicket(sessions.staff.token, ticket._id))!;
    } },
  };

  /**
   * A prepared Ticket is used again for as long as nobody changed it. A changed one
   * is archived, so the same page file finds the same screen each time.
   */
  const memory = join(root, "node_modules/.cache/ticket/page-scenes.json");
  type Known = Record<string, { id: string; state: string }>;
  /** An answer or a reply changes the row but not its version, so the whole row counts. */
  const stateOf = (row: Row) => JSON.stringify(row);
  /** After this long a question is nearly due, and the screen would say so. */
  const SCENE_AGE = 12 * 3_600_000;
  const remembered = () => { try { return JSON.parse(readFileSync(memory, "utf8")) as Known; } catch { return {}; } };
  const keyOf = (name: string, language: PageLanguage) => `${convexURL} ${name} ${language}`;
  const archive = (staff: StageSession, row: Row) => convex.mutation(api.tickets.archiveTicket, { token: staff.token, id: row._id, expectedVersion: row.version }).catch(() => undefined);
  async function prepared(name: string, language: PageLanguage, sessions: { staff: StageSession; customer: StageSession }, projectId: string) {
    const known = remembered(), key = keyOf(name, language), before = known[key];
    const row = before && await readTicket(sessions.staff.token, before.id).catch(() => null);
    if (row && stateOf(row) === before.state && row.lifecycle !== "archived" && Date.now() - row.createdAt < SCENE_AGE) return row;
    if (row && row.lifecycle !== "archived") await archive(sessions.staff, row);
    const made = await SCENES[name].make(sessions, word => SCENE_WORDS[word][language], projectId);
    mkdirSync(dirname(memory), { recursive: true });
    writeFileSync(memory, JSON.stringify({ ...known, [key]: { id: made._id, state: stateOf(made) } }));
    return made;
  }
  async function openScene(name: string, language: PageLanguage) {
    const [staff, customer] = await signedIn(() => Promise.all([signIn(STAGE_STAFF), signIn(STAGE_CUSTOMER)])), sessions = { staff, customer }, projectId = await sampleShop(staff, customer);
    // Only sample Tickets in this language, and nothing an earlier page left behind.
    const tidy = async (shown: ReadonlySet<string>) => {
      const { page } = await convex.query(api.tickets.pageTickets, { token: staff.token, projectId, lifecycle: "active", paginationOpts: { numItems: 50, cursor: null } }) as { page: Row[] };
      for (const { _id } of page) if (!shown.has(_id)) { const row = await readTicket(staff.token, _id); if (row) await archive(staff, row); }
    };
    if (name !== "home") {
      const { person } = SCENES[name], row = await prepared(name, language, sessions, projectId);
      if (person === "staff") await tidy(new Set([row._id, ...Object.entries(remembered()).filter(([key]) => key.startsWith(`${convexURL} `) && key.endsWith(` ${language}`)).map(([, { id }]) => id)]));
      return `/${person}?project=${SHOP}${person === "staff" ? "&view=queue" : ""}&ticket=${row._id}`;
    }
    // The customer's first screen: three issues in three states.
    const shown = new Set<string>();
    for (const scene of ["resolved", "with-photos", "question-waiting"]) shown.add((await prepared(scene, language, sessions, projectId))._id);
    await tidy(shown);
    return `/customer?project=${SHOP}`;
  }

  /** A plain sentence instead of a stack trace when the app is not there. */
  const signedIn = <T>(run: () => Promise<T>) => run().catch((error: Error): never => {
    throw new TicketCliError("PAGE_STAGE_CLOSED", "The local app does not answer, or it has no sample data yet.", EXIT.auth,
      `In ${root}: start \`pnpm dev\`. New checkout: ${SETUP} (${error.message})`);
  });
  async function person(role: "staff" | "customer", context: BrowserContext) {
    await useSessions(context, { [role]: await signedIn(() => signIn(role === "staff" ? STAGE_STAFF : STAGE_CUSTOMER)) });
  }

  const stage: PageStage = {
    address: baseURL,
    start: `pnpm dev in ${root}`,
    people: { customer: context => person("customer", context), staff: context => person("staff", context) },
    personFor: path => /^\/staff\b/.test(path) ? "staff" : /^\/customer\b/.test(path) ? "customer" : undefined,
    language: useLanguage,
    scenes: Object.fromEntries(["home", ...Object.keys(SCENES)].map(name => [name, ({ language }: { language: PageLanguage }) => openScene(name, language)])),
    network: context => network(context, { uploads: true }),
  };
  return { stage, ports, baseURL, convexURL, authSuffix, convex, photos, signIn, useSessions, useLanguage, network, posProject, readTicket, referenceOf, newStaffTicket, newCustomerTicket, planSteps, agentWorks };
}
