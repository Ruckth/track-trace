import type { ShareAudience } from "./cli";
/**
 * The Ticket SDK for agents and scripts.
 *
 *   import { connectTickets } from "./scripts/ticket/sdk";
 *   const tt = await connectTickets();            // development
 *   const { tickets } = await tt.find({ text: "printer", status: ["open"] });
 *   await tt.update(tickets.map(t => t.ref), { status: "in_progress", assignee: "me" });
 *
 * Every method is one round trip, with the staff session the CLI already saved
 * or the Ticket key in TICKET_KEY. The CLI commands, `ticket run` scripts and
 * tool definitions are thin layers over this client.
 */
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import { AgentTickets, defined, ticketRef, type AgentArgs, type AgentCall, type AgentResult, type CreateInput } from "../../shared/ticket-agent";
import { TicketError } from "../../shared/ticket-errors";
import { validateTicketText } from "../../shared/ticket-state";
import { normalizeRequestId } from "../../convex/ticket_requests";
import type { Deployment } from "./deployment";
import { internalError, validated } from "./errors";
import { defaultDeps } from "./environment";
import { callWithKey, ticketKey } from "./key";
import { classifyRemoteError, executeTicketCommand, type LiveTicketCommand, type RunTrace, type TicketCliDeps } from "./run";
import type { attachmentOutput, createOutput, dryRunOutput, pageListOutput, pagePublishOutput, pageRevokeOutput, pageShareOutput } from "./output";
import { TicketSessions } from "./session";
import type { StudyInput } from "../../shared/ticket-study";
import { requireNoOpenStudy } from "./study-folder";

export type * from "../../shared/ticket-agent";
export { TicketError } from "../../shared/ticket-errors";

const AGENT_FUNCTIONS = {
  overview: (http: ConvexHttpClient, args: AgentArgs<"overview">) => http.query(api.agent.overview, args),
  today: (http: ConvexHttpClient, args: AgentArgs<"today">) => http.query(api.agent.today, args),
  find: (http: ConvexHttpClient, args: AgentArgs<"find">) => http.query(api.agent.find, args),
  read: (http: ConvexHttpClient, args: AgentArgs<"read">) => http.query(api.agent.read, args),
  change: (http: ConvexHttpClient, args: AgentArgs<"change">) => http.mutation(api.agent.change, args),
  version: (http: ConvexHttpClient, args: AgentArgs<"version">) => http.mutation(api.agent.version, args),
  note: (http: ConvexHttpClient, args: AgentArgs<"note">) => http.mutation(api.agent.note, args),
  same: (http: ConvexHttpClient, args: AgentArgs<"same">) => http.mutation(api.agent.same, args),
};

/** An access token the deployment refused before running anything: safe to replace and send again. */
function accessRejected(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  return /AUTH_REQUIRED|InvalidAuthHeader|Unauthenticated|Could not verify OIDC/.test(text);
}

export class TicketClient extends AgentTickets {
  private http?: ConvexHttpClient;
  private bearer?: string;

  constructor(readonly deployment: Deployment, private readonly deps: TicketCliDeps, private readonly sessions = new TicketSessions(deps)) { super(); }

  protected newRequestId() { return this.deps.newRequestId(); }
  protected requestId(given: string | undefined) { return validated(() => normalizeRequestId(given ?? this.newRequestId())); }

  protected async send<K extends AgentCall>(name: K, args: AgentArgs<K>): Promise<AgentResult<K>> {
    const call = AGENT_FUNCTIONS[name] as unknown as (http: ConvexHttpClient, args: AgentArgs<K>) => Promise<AgentResult<K>>;
    try {
      if (name === "change" || name === "note" || name === "same") requireNoOpenStudy(this.deps.studies, this.deps.now());
      const key = ticketKey(this.deps.env);
      if (key) return await callWithKey(this.deps, this.deployment, key, name, args);
      try {
        return await call(await this.connection(), args);
      } catch (error) {
        if (!accessRejected(error)) throw error;
        return await call(await this.connection(this.bearer), args);
      }
    } catch (error) {
      throw classifyRemoteError(error, this.deployment);
    }
  }

  async create(input: CreateInput) {
    return await this.command<ReturnType<typeof createOutput>>(this.creation(input, false));
  }

  async preview(input: CreateInput) {
    return await this.command<ReturnType<typeof dryRunOutput>>(this.creation(input, true));
  }

  async attach(ref: string, input: { image: string[]; expectedVersion: number; requestId?: string }) {
    return await this.command<ReturnType<typeof attachmentOutput>>(defined({ kind: "attach" as const, deployment: this.deployment, ref: ticketRef(ref),
      images: input.image, expectedVersion: input.expectedVersion, requestId: input.requestId }));
  }

  async publishPage(ref: string, source: string, options: { entry?: string; replace?: string; retake?: boolean; requestId?: string } = {}) {
    return await this.command<ReturnType<typeof pagePublishOutput>>(defined({ kind: "pagePublish" as const, deployment: this.deployment, ref: ticketRef(ref), source, ...options }));
  }

  async pages(ref: string) {
    return await this.command<ReturnType<typeof pageListOutput>>({ kind: "pageList", deployment: this.deployment, ref: ticketRef(ref) });
  }

  async sharePage(ref: string, pageId: string, audience: ShareAudience, options: { message?: string; requestId?: string } = {}) {
    return await this.command<ReturnType<typeof pageShareOutput>>(defined({ kind: "pageShare" as const, deployment: this.deployment, ref: ticketRef(ref), pageId, audience, ...options }));
  }

  async revokePage(ref: string, pageId: string) {
    return await this.command<ReturnType<typeof pageRevokeOutput>>({ kind: "pageRevoke", deployment: this.deployment, ref: ticketRef(ref), pageId });
  }

  /** Where this checkout keeps its studies, and the time that decides which are open. */
  get studyPlace() {
    if (this.deps.studies === undefined) throw internalError("This client has no folder for studies.");
    return { folder: this.deps.studies, now: this.deps.now(), pictures: this.deps.pictures };
  }

  /**
   * Puts many Tickets into files, each for one cheap sub agent that the caller
   * starts. No Ticket changes from this checkout until `studied` answered.
   */
  async study(question?: string, input: StudyInput = {}) {
    return await (await import("./study")).startStudy(this, question, input, this.studyPlace);
  }

  /** The checked answer of a study, or which file still needs a sub agent. */
  async studied(id?: string, options: { partial?: boolean; join?: boolean } = {}) {
    return (await import("./study")).readStudy(id, options, this.studyPlace);
  }

  private creation(input: CreateInput, dryRun: boolean): LiveTicketCommand {
    return { kind: "create", deployment: this.deployment, images: input.image ?? [], dryRun, request: validated(() => defined({
      ...validateTicketText(input.title, input.description ?? ""),
      requestId: input.requestId === undefined ? undefined : normalizeRequestId(input.requestId),
      projectKey: input.project?.trim().toUpperCase(), customer: input.customer, toldVia: input.via,
    })) };
  }

  /** The existing create, image and page commands, on this client's session. */
  async command<T>(command: LiveTicketCommand): Promise<T> {
    const trace: RunTrace = {};
    try {
      return await executeTicketCommand(command, this.deps, trace, this.sessions) as T;
    } catch (error) {
      throw new TicketError(classifyRemoteError(error, this.deployment), trace.requestId, trace.cleanupUnknown);
    }
  }

  private async connection(rejected?: string) {
    const { url, token } = await this.sessions.access(this.deployment, { rejected, singleCall: true });
    this.http ??= new ConvexHttpClient(url, { logger: false, skipConvexDeploymentUrlCheck: true });
    if (token !== this.bearer) this.http.setAuth(this.bearer = token);
    return this.http;
  }
}

/** Development by default. Production is used only when asked for by name. */
export async function connectTickets(options: { target?: Deployment } = {}): Promise<TicketClient> {
  const target = options.target ?? "dev";
  return new TicketClient(target, defaultDeps(target));
}
