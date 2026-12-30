/**
 * The boundary to the deployment. The CLI calls the same public Convex functions
 * the app calls; it adds no second authorization scheme and no second workflow.
 *
 * `TicketRemote` is the seam the orchestration layer depends on, so command
 * behavior can be tested without a deployment.
 */

import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { errorCode } from "../../shared/errors";
import { api } from "../../convex/_generated/api";
import type { TicketDetail } from "../../shared/ticket-contracts";
import type { Id } from "../../convex/_generated/dataModel";
import type { TicketRef } from "./cli";
import type { MediaTarget, StoredMedia } from "../../shared/send-media";
import type { PageBundle } from "./pages";
import type { PageSource } from "./page-template";
import type { ShareAudience } from "./cli";
import type { PlanInput, StepUpdate } from "../../shared/ticket-steps";
import { pageFormData, templateFormData, type PageAudience, type PageTitle } from "../../shared/ticket-pages";
import type { AskQuestion } from "../../shared/customer-asks";
import { toStoredTicketStatus, type TicketStatus } from "../../shared/ticket-status-words";

export type TicketDocument = TicketDetail;
export type TicketAsk = FunctionReturnType<typeof api.asks.get>;
export type TicketAskSaveInput = { id: TicketDocument["_id"]; title: string; questions: AskQuestion[]; neededBy?: number; requestId: string };
export type TicketAskSaved = { id: string; revision: number; state: TicketAsk["state"] };

export type CurrentSession = {
  role: "staff" | "customer" | "pending";
  name: string | null;
  email: string | null;
};

/** A Convex Auth session: short-lived access JWT plus the rotating refresh token. */
export type SessionTokens = { accessToken: string; refreshToken: string; refreshTokenExpiresAt: number };

type TicketCreateInput = Pick<FunctionArgs<typeof api.tickets.createTextTicket>, "title" | "description" | "requestId" | "projectKey" | "toldVia"> & { customer?: string };
type TicketCreateResult = { ticket: TicketDocument; created: boolean; requestId: string };
type TicketUpdateInput = { ref: TicketRef; title?: string; description?: string; expectedVersion: number };
type TicketStatusInput = { ref: TicketRef; status: TicketStatus; expectedVersion: number };
type TicketUploadIntent = {
  intentId: Id<"uploadIntents">;
  secret: string;
  ticketId?: Id<"tickets">;
  /** The app Worker that stores the files. */
  host: string;
  resumed: boolean;
  files: MediaTarget[];
};
type TicketUploadCredentials = Pick<TicketUploadIntent, "intentId" | "secret">;
export type TicketAttachInput = TicketUploadCredentials & {
  requestId: string;
  id: Id<"tickets">;
  expectedVersion: number;
  media: StoredMedia[];
};

export type TicketPage = { pageId: string; url?: string; entry: string; fileCount: number; totalBytes: number; publishedAt: number;
  /** Only for a template page: `appUrl` is where staff open it. */
  template?: string; title?: PageTitle; audience?: PageAudience; appUrl?: string; customerUrl?: string };
export type TicketPageShareInput = { id: TicketDocument["_id"]; pageId: string; audience: ShareAudience; requestId: string; message?: string };
export type TicketPagePublishInput = { ticket: string; requestId: string; bundle: PageBundle };
export type TicketTemplatePublishInput = { ticket: string; requestId: string; source: string; pictures: Array<{ name: string; bytes: Uint8Array }>; designs?: Array<{ name: string; code: string }>; /** The page that gets this as its new version. */ replace?: string };
export type TicketPageSource = PageSource & { /** Reads one of its files. */ picture: (file: string) => Promise<Uint8Array> };
export type TicketPagePublishResult = TicketPage & { created: boolean; requestId: string;
  /** What the Ticket's LINE chat would read once the page is shared. Absent: no chat reads along. */
  group?: { chat: string } & ({ kind: "page"; pictures: number } | { kind: "price"; accepts: boolean } | { kind: "questions" }) };

export type TicketSteps = FunctionReturnType<typeof api.steps.read>;
export type StepLink = NonNullable<FunctionArgs<typeof api.steps.update>["links"]>[number];
export type StepChange = { updates: StepUpdate[]; say?: string; question?: string; choices?: string[]; links?: StepLink[] };

export interface TicketRemote {
  /** Named staff sign-in: Google start/complete through the same guarded adapter as the browser. */
  startGoogle(url: string, redirectTo: string): Promise<{ redirect: string; state: string }>;
  completeGoogle(url: string, code: string, state: string): Promise<SessionTokens | null>;
  /** Disposable local backend only (LOCAL_FIXTURES_ENABLED on a loopback deployment). */
  signInLocalFixture(url: string, email: string): Promise<SessionTokens | null>;
  /** Rotates the refresh token; null when the session no longer exists. */
  refresh(url: string, refreshToken: string): Promise<SessionTokens | null>;
  currentSession(url: string, token: string): Promise<CurrentSession | null>;
  logout(url: string, refreshToken: string): Promise<void>;
  list(url: string, token: string, projectKey: string | undefined, includeArchived: boolean): Promise<TicketDocument[]>;
  get(url: string, token: string, ref: TicketRef, includeArchived: boolean): Promise<TicketDocument | null>;
  create(url: string, token: string, input: TicketCreateInput): Promise<TicketCreateResult>;
  /** The customer a name or an id means; a name that is not clear is refused with the near ones. */
  customerNamed(url: string, token: string, input: { customer: string; projectKey?: string }): Promise<string | undefined>;
  createUploadIntent(url: string, token: string, input: { requestId: string; files: Array<{ name: string; size: number; type: string }> }): Promise<TicketUploadIntent>;
  cancelUploadIntent(url: string, token: string, input: TicketUploadCredentials): Promise<void>;
  attachImages(url: string, token: string, input: TicketAttachInput): Promise<void>;
  update(url: string, token: string, input: TicketUpdateInput): Promise<TicketDocument>;
  changeStatus(url: string, token: string, input: TicketStatusInput): Promise<TicketDocument>;
  archive(url: string, token: string, ref: TicketRef, expectedVersion: number): Promise<TicketDocument>;
  restore(url: string, token: string, ref: TicketRef, expectedVersion: number): Promise<TicketDocument>;
  /** Creates the draft; a retry with the same request id returns the same ask. */
  saveAsk(url: string, token: string, input: TicketAskSaveInput): Promise<TicketAskSaved>;
  sendAsk(url: string, token: string, id: string, revision: number): Promise<TicketAsk["state"]>;
  listAsks(url: string, token: string, id: TicketDocument["_id"]): Promise<TicketAsk[]>;
  publishPage(url: string, token: string, input: TicketPagePublishInput): Promise<TicketPagePublishResult>;
  /** A page only staff can open, for a step to link to. */
  publishTemplate(url: string, token: string, input: TicketTemplatePublishInput): Promise<TicketPagePublishResult>;
  publishStepPage(url: string, token: string, input: TicketPagePublishInput): Promise<Id<"ticketPages">>;
  listPages(url: string, token: string, id: TicketDocument["_id"]): Promise<TicketPage[]>;
  readPage(url: string, token: string, input: { id: TicketDocument["_id"]; ticket: string; pageId: string }): Promise<TicketPageSource>;
  sharePage(url: string, token: string, input: TicketPageShareInput): Promise<{ page: TicketPage; changed: boolean; told: boolean; askId?: string }>;
  revokePage(url: string, token: string, pageId: string): Promise<boolean>;
  readSteps(url: string, token: string, ticket: string): Promise<TicketSteps>;
  saveSteps(url: string, token: string, input: PlanInput & { ticket: string; requestId: string }): Promise<FunctionReturnType<typeof api.steps.savePlan>>;
  updateSteps(url: string, token: string, input: StepChange & { ticket: string; requestId: string }): Promise<{ changed: number; replayed: boolean }>;
}

/**
 * Which reads a Ticket write may see: the state it is about to change, and the
 * state it produces. Archiving reads an active Ticket and returns an archived
 * one; restoring does the reverse.
 */
type ArchivedVisibility = { before: boolean; after: boolean };

const WITHIN_ACTIVE: ArchivedVisibility = { before: false, after: false };
const ARCHIVING: ArchivedVisibility = { before: false, after: true };
const RESTORING: ArchivedVisibility = { before: true, after: false };

/** The list of a customer's Tickets also says whom the words mean. */
export const customerCheck = ({ customer, projectKey }: { customer: string; projectKey?: string }) => ({ customer, limit: 1, ...(projectKey === undefined ? {} : { projectKeys: [projectKey] }) });

const listedPage = <Page extends { _id: string; entryPath: string }>({ _id, entryPath, ...page }: Page) => ({ ...page, pageId: _id, entry: entryPath });
const bundleForm = (bundle: PageBundle) => pageFormData(bundle.entry, bundle.files.map(file => ({ path: file.path, blob: new Blob([file.bytes as BlobPart]) })));

export class ConvexTicketRemote implements TicketRemote {
  /** A fresh client per call: the access JWT travels only as its auth header. */
  private client(url: string, accessToken?: string) {
    const client = new ConvexHttpClient(url, { logger: false, skipConvexDeploymentUrlCheck: true });
    if (accessToken) client.setAuth(accessToken);
    return client;
  }

  async startGoogle(url: string, redirectTo: string) {
    return await this.client(url).mutation(api.auth.startSignInWithClerk, { redirectTo });
  }

  async completeGoogle(url: string, code: string, state: string) {
    const result = await this.client(url).mutation(api.auth.completeSignInWithClerk, { code, state });
    return result.status === "complete" ? result.tokens : null;
  }

  async signInLocalFixture(url: string, email: string) {
    const result = await this.client(url).mutation(api.auth.signInLocalFixture, { email });
    return result.status === "complete" ? result.tokens : null;
  }

  async refresh(url: string, refreshToken: string) {
    const result = await this.client(url).mutation(api.auth.refreshSession, { refreshToken });
    return result.kind === "rotated" ? result.tokens : null;
  }

  async currentSession(url: string, token: string): Promise<CurrentSession | null> {
    const viewer = await this.client(url, token).query(api.identity.viewer, {});
    if (!viewer) return null;
    if (viewer.kind === "staff") return { role: "staff", name: viewer.name, email: viewer.email };
    if (viewer.kind === "customer") return { role: "customer", name: viewer.displayName, email: null };
    return { role: "pending", name: viewer.name, email: viewer.email };
  }

  async logout(url: string, refreshToken: string) {
    await this.client(url).mutation(api.auth.signOut, { refreshToken });
  }

  async list(url: string, token: string, projectKey: string | undefined, includeArchived: boolean) {
    const client = this.client(url, token);
    const projects = await client.query(api.projects.listProjects, {});
    const scoped = projectKey === undefined ? projects : projects.filter(project => project.key === projectKey.trim().toUpperCase());
    if (projectKey !== undefined && scoped.length === 0) throw new ConvexError({ code: "PROJECT_NOT_FOUND" });
    const tickets: TicketDocument[] = [];
    for (const project of scoped) {
      for (const lifecycle of (includeArchived ? ["active", "archived"] : ["active"]) as Array<"active" | "archived">) {
        let cursor: string | null = null;
        for (;;) {
          const result: FunctionReturnType<typeof api.tickets.pageTicketDetails> = await client.query(api.tickets.pageTicketDetails, { projectId: project._id, lifecycle, paginationOpts: { numItems: 50, cursor } });
          tickets.push(...result.page);
          if (result.isDone) break;
          cursor = result.continueCursor;
        }
      }
    }
    return Array.from(new Map(tickets.map(ticket => [ticket._id, ticket])).values()).sort((a, b) => b._creationTime - a._creationTime);
  }

  async get(url: string, token: string, ref: TicketRef, includeArchived: boolean) {
    return await this.client(url, token).query(api.tickets.getTicketByTicketNumber, { projectKey: ref.projectKey,
      ticketNumber: ref.ticketNumber,
      includeDeleted: includeArchived,
    });
  }

  async create(url: string, token: string, input: TicketCreateInput) {
    return await this.client(url, token).mutation(api.tickets.createTextTicket, { title: input.title, description: input.description, requestId: input.requestId, projectKey: input.projectKey,
      customer: input.customer, toldVia: input.toldVia });
  }

  async customerNamed(url: string, token: string, input: { customer: string; projectKey?: string }) {
    return (await this.client(url, token).query(api.agent.find, customerCheck(input))).customer;
  }

  async createUploadIntent(url: string, token: string, input: { requestId: string; files: Array<{ name: string; size: number; type: string }> }) {
    return await this.client(url, token).mutation(api.uploads.createUploadIntent, { idempotencyKey: input.requestId,
      files: input.files,
    });
  }

  async cancelUploadIntent(url: string, token: string, input: TicketUploadCredentials) {
    const result = await this.client(url, token).mutation(api.uploads.cancelUploadIntent, { intentId: input.intentId, secret: input.secret });
    if (result.state === "failed") throw new ConvexError({ code: "UPLOAD_CLEANUP_FAILED", jobIds: result.jobIds });
  }

  async attachImages(url: string, token: string, input: TicketAttachInput) {
    await this.client(url, token).mutation(api.tickets.attachTicketMedia, { id: input.id,
      media: input.media,
      uploadIntentId: input.intentId,
      uploadIntentSecret: input.secret,
      expectedVersion: input.expectedVersion,
      requestId: input.requestId,
    });
  }

  async update(url: string, token: string, input: TicketUpdateInput) {
    // Omitted fields keep their stored value; the mutation replaces both.
    return await this.write(url, token, input.ref, WITHIN_ACTIVE, async (current) => {
      await this.client(url, token).mutation(api.tickets.editTicket, { id: current._id,
        title: input.title ?? current.title,
        description: input.description ?? current.description,
        expectedVersion: input.expectedVersion,
      });
    });
  }

  async changeStatus(url: string, token: string, input: TicketStatusInput) {
    return await this.write(url, token, input.ref, WITHIN_ACTIVE, async (current) => {
      await this.client(url, token).mutation(api.tickets.updateTicketStatus, { id: current._id,
        status: toStoredTicketStatus(input.status),
        expectedVersion: input.expectedVersion,
      });
    });
  }

  async archive(url: string, token: string, ref: TicketRef, expectedVersion: number) {
    return await this.write(url, token, ref, ARCHIVING, async (current) => {
      await this.client(url, token).mutation(api.tickets.archiveTicket, { id: current._id, expectedVersion });
    });
  }

  async restore(url: string, token: string, ref: TicketRef, expectedVersion: number) {
    return await this.write(url, token, ref, RESTORING, async (current) => {
      await this.client(url, token).mutation(api.tickets.restoreTicket, { id: current._id, expectedVersion });
    });
  }

  async saveAsk(url: string, token: string, input: TicketAskSaveInput) {
    const { id: ticketId, ...ask } = input;
    return await this.client(url, token).mutation(api.asks.saveDraft, { ticketId, ...ask });
  }

  async sendAsk(url: string, token: string, id: string, revision: number) {
    const result = await this.client(url, token).mutation(api.asks.send, { id: id as Id<"customerAsks">, expectedRevision: revision });
    return result.state;
  }

  async listAsks(url: string, token: string, id: TicketDocument["_id"]) {
    const client = this.client(url, token);
    const asks = await client.query(api.asks.forTicket, { ticketId: id });
    // The list carries content for only the newest answered asks; read each in full.
    return await Promise.all(asks.map(ask => client.query(api.asks.get, { id: ask.id })));
  }

  /**
   * Publishes through the deployment's HTTP page route. The Convex site origin is
   * read from the deployment, so local and hosted backends need no extra setting.
   */
  async publishPage(url: string, token: string, input: TicketPagePublishInput) {
    return await this.sendPage<TicketPagePublishResult>(url, token, input, bundleForm(input.bundle));
  }

  /** The content file and its pictures. The deployment checks them and draws the page itself. */
  async publishTemplate(url: string, token: string, input: TicketTemplatePublishInput) {
    const form = templateFormData(input.source, [...input.pictures.map(picture => ({ path: picture.name, blob: new Blob([picture.bytes as BlobPart]) })), ...(input.designs ?? []).map(design => ({ path: design.name, blob: new Blob([design.code]) }))]);
    try { return await this.sendPage<TicketPagePublishResult>(url, token, input, form, input.replace === undefined ? {} : { "X-Ticket-Page-Replace": input.replace }); }
    catch (error) {
      // A deployment from before template pages does not know the `page` field.
      throw errorCode(error) === "PAGE_FORM_INVALID" ? new ConvexError({ code: "PAGE_TEMPLATES_MISSING" }) : error;
    }
  }

  async publishStepPage(url: string, token: string, input: TicketPagePublishInput) {
    return (await this.sendPage<{ pageId: string }>(url, token, input, bundleForm(input.bundle), { "X-Ticket-Page-Audience": "staff" })).pageId as Id<"ticketPages">;
  }

  private async sendPage<Result>(url: string, token: string, input: { ticket: string; requestId: string }, form: FormData, extra: Record<string, string> = {}): Promise<Result> {
    const { siteUrl } = await this.client(url, token).query(api.pages.publishTarget, {});
    const response = await fetch(`${siteUrl}/v1/tickets/${encodeURIComponent(input.ticket)}/pages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "X-Ticket-Image-Policy": "v1", "Idempotency-Key": input.requestId, ...extra }, body: form,
    });
    const body = await response.json().catch(() => null) as ({ ok: true } & Result) | { ok: false; code?: string; problems?: string[] } | null;
    if (!response.ok || !body?.ok) {
      const refused = body && !body.ok ? body : undefined;
      throw new ConvexError({ code: refused?.code || "PAGE_PUBLISH_UNKNOWN",
        ...(refused?.problems?.length ? { detail: `The deployment refused the content file:\n${refused.problems.map(line => `  ${line}`).join("\n")}` } : {}) });
    }
    const { ok: _ok, ...page } = body;
    return page as Result;
  }

  async listPages(url: string, token: string, id: TicketDocument["_id"]) {
    const pages = await this.client(url, token).query(api.pages.listTicketPages, { id });
    return pages.map(listedPage);
  }

  /** The content file comes from the deployment, the pictures from where readers get them. */
  async readPage(url: string, token: string, { id, ticket, pageId }: { id: TicketDocument["_id"]; ticket: string; pageId: string }) {
    const client = this.client(url, token), { siteUrl } = await client.query(api.pages.publishTarget, {});
    const response = await fetch(`${siteUrl}/v1/tickets/${encodeURIComponent(ticket)}/pages/${encodeURIComponent(pageId)}/source`, { headers: { Authorization: `Bearer ${token}` } });
    const source = await response.json().catch(() => null) as ({ ok: true } & PageSource) | { ok: false; code?: string } | null;
    if (!response.ok || !source?.ok) throw new ConvexError({ code: source && !source.ok && source.code || "REMOTE_CALL_FAILED" });
    const opened = await client.mutation(api.pages.openPage, { id, pageId: pageId as Id<"ticketPages"> });
    if (!opened) throw new ConvexError({ code: "PAGE_UNAVAILABLE" });
    const { ok: _ok, ...page } = source;
    return { ...page, picture: async (file: string) => {
      const answer = await fetch(new URL(encodeURIComponent(file), opened.url));
      if (!answer.ok) throw new ConvexError({ code: "PAGE_UNAVAILABLE" });
      return new Uint8Array(await answer.arrayBuffer());
    } };
  }

  async sharePage(url: string, token: string, { pageId, ...input }: TicketPageShareInput) {
    const { page, ...result } = await this.client(url, token).mutation(api.pages.sharePage, { ...input, pageId: pageId as Id<"ticketPages"> });
    return { ...result, page: listedPage(page) };
  }

  async revokePage(url: string, token: string, pageId: string) {
    const result = await this.client(url, token).mutation(api.pages.revokeTicketPage, { pageId: pageId as Id<"ticketPages"> });
    return result.revoked;
  }

  async readSteps(url: string, token: string, ticket: string) {
    return await this.client(url, token).query(api.steps.read, { ticket });
  }

  async saveSteps(url: string, token: string, input: PlanInput & { ticket: string; requestId: string }) {
    return await this.client(url, token).mutation(api.steps.savePlan, input);
  }

  async updateSteps(url: string, token: string, input: StepChange & { ticket: string; requestId: string }) {
    return await this.client(url, token).mutation(api.steps.update, input);
  }

  /**
   * Resolves the Ticket reference to the document id the mutations take, applies
   * the mutation, then reads the Ticket back so callers always report the state
   * the deployment now holds.
   */
  private async write(
    url: string,
    token: string,
    ref: TicketRef,
    archived: ArchivedVisibility,
    mutate: (current: TicketDocument) => Promise<void>,
  ) {
    const current = await this.requireTicket(url, token, ref, archived.before);
    await mutate(current);
    return await this.requireTicket(url, token, ref, archived.after);
  }

  /** Reports the domain's own not-found code so the CLI classifies it once. */
  private async requireTicket(url: string, token: string, ref: TicketRef, includeArchived: boolean) {
    const ticket = await this.get(url, token, ref, includeArchived);
    if (!ticket) throw new Error("TICKET_UNAVAILABLE");
    return ticket;
  }
}
