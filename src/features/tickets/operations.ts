import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { AnnotationDraftInput, AnnotationUpdateInput } from "@/lib/types";
import type { TicketStatus } from "@/lib/types";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { errorCode } from "../../../shared/errors";
import type { Closing } from "../../../shared/ticket-closing";

type Functions = {
  edit: typeof api.tickets.editTicket; undoEdit: typeof api.tickets.undoTicketEdit;
  status: typeof api.tickets.updateTicketStatus; undoStatus: typeof api.tickets.undoTicketStatus;
  urgency: typeof api.tickets.updateUrgencyScore; undoUrgency: typeof api.tickets.undoUrgencyScore;
  planned: typeof api.tickets.updatePlannedFor; undoPlanned: typeof api.tickets.undoPlannedFor;
  archive: typeof api.tickets.archiveTicket; restore: typeof api.tickets.restoreTicket;
  addAnnotation: typeof api.annotations.addAnnotation; updateAnnotation: typeof api.annotations.updateAnnotation;
  undoAnnotation: typeof api.annotations.undoAnnotationUpdate; removeAnnotation: typeof api.annotations.removeAnnotation;
  restoreAnnotation: typeof api.annotations.restoreAnnotation;
};
export type TicketAdapter = { [K in keyof Functions]: (args: FunctionArgs<Functions[K]>) => Promise<FunctionReturnType<Functions[K]>> };
type TicketTarget = { _id: Id<"tickets">; version: number; ticketNumber: number; projectKey: string };
export type OperationMessage = "ticketUpdated" | "statusUpdated" | "urgencySaved" | "daySaved" | "dayRemoved" | "ticketArchived" | "ticketDeleted" | "ticketRestored" | "commentUpdated" | "commentDeleted" | "commentRestored";
export class TicketOperationFailure extends Error {
  readonly data: { code: string };
  readonly disposition: "conflict" | "rejected" | "unknown";
  constructor(error: unknown) {
    const code = errorCode(error);
    super(code ?? "UNKNOWN_OUTCOME");
    this.data = { code: code ?? "UNKNOWN_OUTCOME" };
    this.disposition = code === "VERSION_CONFLICT" ? "conflict" : code ? "rejected" : "unknown";
  }
}

/** The status transition a notice reports, so it can name the status and the shop can read the reward it paid. */
export type StatusDetail = { ticketId: Id<"tickets">; version: number; status?: TicketStatus };
export type OperationNotices = {
  success: (message: OperationMessage, reference: string, undo?: () => Promise<{ version: number } | null>, detail?: StatusDetail) => void;
  /** Taken when a write starts; returns false once notices were dismissed (a Project switch or sign-out). */
  current?: () => () => boolean;
};

/** Captures the version of the user's intent. Conflicts are never silently retried. */
export function ticketOperations(adapter: TicketAdapter, notices: OperationNotices) {
  async function run<T>(call: () => Promise<T>): Promise<T> {
    try { return await call(); } catch (error) { throw new TicketOperationFailure(error); }
  }
  const target = (item: TicketTarget) => ({ id: item._id, expectedVersion: item.version });
  const reference = (item: TicketTarget) => formatTicketNumber(item.ticketNumber, item.projectKey);
  /** Runs the write, then its notice, unless notices were dismissed since `current` was taken: at the write, or earlier when it had to wait. */
  async function settle<T>(call: () => Promise<T>, notify: (result: T) => void, current = notices.current?.()) {
    const result = await run(call);
    if (current?.() ?? true) notify(result);
    return result;
  }
  const announce = <T extends { version: number; eventId?: string | null }>(item: TicketTarget, call: () => Promise<T>, message: OperationMessage, undo: (result: T) => Promise<{ version: number } | null>, status?: TicketStatus, live?: () => boolean) =>
    settle(call, result => {
      if (result.eventId) notices.success(message, reference(item), () => run(() => undo(result)),
        status && { ticketId: item._id, version: result.version, status });
    }, live);
  return {
    edit: (item: TicketTarget, title: string, description: string) => announce(item, () => adapter.edit({ ...target(item), title, description }), "ticketUpdated", result => adapter.undoEdit({ eventId: result.eventId!, expectedVersion: result.version })),
    status: (item: TicketTarget & Partial<Pick<TicketSummary, "openAsks">>, status: TicketStatus, live?: () => boolean, closing?: Closing, fixedIn?: string) => announce(item, () => adapter.status({
      ...target(item), status, ...(status === "done" && { seenAsks: item.openAsks?.map(ask => ask.id) ?? [] }), ...(closing && { closing }), ...(fixedIn && { fixedIn }),
    }), "statusUpdated", result => adapter.undoStatus({ eventId: result.eventId!, expectedVersion: result.version }), status, live),
    urgency: (item: TicketTarget, urgencyScore: number | undefined) => announce(item, () => adapter.urgency({ ...target(item), urgencyScore }), "urgencySaved", result => adapter.undoUrgency({ eventId: result.eventId!, expectedVersion: result.version })),
    /** `reason` says why a day moved, and the customer reads it. */
    planned: (item: TicketTarget, plannedFor: number | undefined, reason?: string) => announce(item, () => adapter.planned({ ...target(item), plannedFor, ...(reason && { reason }) }),
      plannedFor === undefined ? "dayRemoved" : "daySaved", result => adapter.undoPlanned({ eventId: result.eventId!, expectedVersion: result.version })),
    archive: (item: TicketTarget, customer = false, live?: () => boolean) => settle(() => adapter.archive(target(item)), result =>
      notices.success(customer ? "ticketDeleted" : "ticketArchived", reference(item), customer ? undefined : () => run(() => adapter.restore({ id: item._id, expectedVersion: result.version }))), live),
    restore: (item: TicketTarget) => settle(() => adapter.restore(target(item)), () => notices.success("ticketRestored", reference(item))),
    addAnnotation: (item: TicketTarget, input: AnnotationDraftInput) => run(() => adapter.addAnnotation({ ...target(item), ...input })),
    updateAnnotation: (item: TicketTarget, input: AnnotationUpdateInput) => announce(item, () => adapter.updateAnnotation({ ...target(item), ...input }), "commentUpdated", result => adapter.undoAnnotation({ eventId: result.eventId!, expectedVersion: result.version })),
    async removeAnnotation(item: TicketTarget, annotationId: string) {
      await settle(() => adapter.removeAnnotation({ ...target(item), annotationId }), result =>
        notices.success("commentDeleted", reference(item), () => run(() => adapter.restoreAnnotation({ id: item._id, annotationId, expectedVersion: result.version }))));
    },
    async restoreAnnotation(item: TicketTarget, annotationId: string) {
      await settle(() => adapter.restoreAnnotation({ ...target(item), annotationId }), () => notices.success("commentRestored", reference(item)));
    },
  };
}
