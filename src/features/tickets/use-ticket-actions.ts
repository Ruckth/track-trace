import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import type { Closing } from "../../../shared/ticket-closing";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import type { useConfirm } from "@/components/ui/confirm";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { useStepCopy } from "@/lib/step-copy";
import type { TicketStatus } from "@/lib/types";
import { useReadLineChat } from "./adapters/closing";
import { useFreshTicket } from "./adapters/fresh-ticket-status";
import type { useWorkspaceTicket } from "./adapter";
import { currentNotices } from "./operation-notices";
import { TicketOperationFailure } from "./operations";
import type { useHeldReplies } from "./reply-drafts";
import type { useCloseSheet } from "./use-close-sheet";
import type { useTicketOperations } from "./use-ticket-operations";
import type { useTicketStatusMoves } from "./use-ticket-status-moves";

type TicketId = Id<"tickets">;

/** Says why work cannot start yet. It loads when first needed. */
const explainBlockedStart = (...args: Parameters<typeof import("@/features/quotes/staff-list").startBlocked>) =>
  import("@/features/quotes/staff-list").then(module => module.startBlocked(...args));

/** What a status move, a restore and an archive do, for every place in the staff workspace that offers them. */
export function useTicketActions({ moves, operations, heldReplies, closeSheet, ask, lineEnabled, hasVersions, rows, selected, openedTicket, openTicket }: {
  moves: ReturnType<typeof useTicketStatusMoves>;
  operations: ReturnType<typeof useTicketOperations>;
  heldReplies: ReturnType<typeof useHeldReplies>;
  closeSheet: ReturnType<typeof useCloseSheet>;
  ask: ReturnType<typeof useConfirm>["ask"];
  lineEnabled: boolean;
  /** The Project names versions, so a resolve asks which one. */
  hasVersions: boolean;
  /** The Tickets the list holds. */
  rows: TicketSummary[];
  selected: ReturnType<typeof useWorkspaceTicket>;
  /** The Ticket in the address. */
  openedTicket: string | null;
  openTicket: (id: TicketId) => void;
}) {
  // Kept out of the React Compiler, like the workspace that uses it.
  "use no memo";
  const { t, language } = useI18n();
  const staffCopy = useStaffCopy();
  const stepCopy = useStepCopy();
  const readTicket = useFreshTicket();
  const readLineChat = useReadLineChat();
  const [restoring, setRestoring] = useState<Set<string>>(() => new Set());
  const inFlight = useRef(new Set<string>());
  const busy = useMemo(() => new Set([...moves.busy, ...restoring]), [moves.busy, restoring]);
  /** Sends a reply that has to go first, then returns the Ticket as that left it. Throws when either did not work. */
  async function afterHeldReply<Shown extends Pick<TicketSummary, "_id" | "projectId" | "version">>(shown: Shown, closing: boolean) {
    const version = await heldReplies.sendBefore(shown._id, shown.version, closing);
    if (version === undefined) return shown;
    // Without this look the question that just went would be missing from what the change ends.
    const fresh = await readTicket(shown.projectId, shown._id);
    if (!fresh) throw new Error("TICKET_UNAVAILABLE");
    return { ...shown, ...fresh, version };
  }
  /** Every way to resolve a Ticket passes here, so work that is left is never closed by accident. */
  async function moveItem(shown: Parameters<typeof moves.moveItem>[0] & Pick<TicketSummary, "status" | "steps" | "needs"> & { hasCustomerOwner?: boolean; lineLinked?: boolean }, status: TicketStatus,
    /** What the customer reads, where it was typed already, so no sheet asks for it. */
    words?: Closing) {
    const { needs } = shown;
    if (status === "in_progress" && needs && shown.status !== "done" && shown.status !== "in_progress") {
      const reference = formatTicketNumber(shown.ticketNumber, shown.projectKey);
      void explainBlockedStart(reference, needs, language, openedTicket === shown._id ? {} : { open: () => openTicket(shown._id) });
      return null;
    }
    let item: typeof shown;
    const live = currentNotices();
    // The reply may ask something, and a resolved Ticket takes none.
    try { item = await afterHeldReply(shown, status === "done"); }
    catch (error) {
      // The reply's form, or a toast without it, says already why it did not go.
      if (live() && !heldReplies.didNotGo(shown._id)) toast.error(`${formatTicketNumber(shown.ticketNumber, shown.projectKey)} · ${localizeError(error, t)}`);
      return null;
    }
    if (item !== shown && item.status === status) return null;
    const left = item.steps ? item.steps.total - item.steps.done : 0;
    const unanswered = item.openAsks?.reduce((total, asked) => total + asked.questionCount, 0) ?? 0;
    const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
    // Somebody outside sees it: a customer in the app, or a LINE group. Only a Ticket that came from a chat
    // has to be asked about, so no other resolve waits. When the question fails, ask the person.
    const seenOutside = status === "done" && !words && (item.hasCustomerOwner === true
      || item.lineLinked === true && lineEnabled && Boolean(await readLineChat(item._id).catch(() => true)));
    let closing: Closing | undefined, fixedIn: string | undefined;
    // Another Project is open by now, and these questions are not about it.
    // With nobody outside, a Project that names versions still asks which one.
    // With the words there already, the sheet asks for the version alone.
    const versionOnly = status === "done" && !seenOutside && hasVersions;
    if (seenOutside || versionOnly) {
      const answer = live() ? await closeSheet.ask({ ticketId: item._id, reference, unanswered, left, hasCustomer: item.hasCustomerOwner === true, versionOnly }) : null;
      if (!answer || !live()) return null;
      ({ closing, fixedIn } = answer);
    } else if (status === "done" && (left > 0 || unanswered > 0) && (!live() || !await ask({
      title: unanswered ? staffCopy.unansweredTitle(unanswered) : stepCopy.leftTitle(left),
      description: unanswered ? [staffCopy.unansweredBody(reference), left > 0 && stepCopy.leftTitle(left)].filter(Boolean).join(" ") : stepCopy.leftHint(reference),
      confirmLabel: stepCopy.leftConfirm, confirmVariant: "default" }))) return null;
    const version = await moves.moveItem(item, status, live, closing ?? words, fixedIn);
    if (version !== null && status === "done") closeSheet.resolved(item._id);
    return version;
  }
  /** Resolves true only once the restore is confirmed, so callers keep the Ticket open otherwise. */
  async function restoreItem(id: TicketId): Promise<boolean> {
    const item = rows.find(row => row._id === id) ?? (selected?._id === id ? selected : null);
    if (!item || busy.has(id) || inFlight.current.has(id)) return false;
    inFlight.current.add(id);
    setRestoring(new Set(inFlight.current));
    return confirmRestore(item).finally(() => { inFlight.current.delete(id); setRestoring(new Set(inFlight.current)); });
  }
  async function confirmRestore(item: Parameters<typeof operations.restore>[0] & Pick<TicketSummary, "ticketNumber" | "projectKey" | "projectId">) {
    // The fallback below toasts directly, so it needs the same check as the operation's own notice.
    const live = currentNotices();
    try { await operations.restore(item); return true; }
    catch (error) {
      // A conflict or rejection is reported; the row's live subscription carries the latest version.
      if (!(error instanceof TicketOperationFailure) || error.disposition !== "unknown") throw error;
      // Absence from the archive cannot tell restore, purge claim and lost access apart, so read the Ticket by ID.
      const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
      const current = await readTicket(item.projectId, item._id).catch(() => undefined);
      const quiet = !live();
      if (current?.lifecycle === "active") { if (!quiet) toast.success(staffCopy.restoreConfirmed(reference)); return true; }
      if (quiet) return false;
      if (current?.lifecycle === "archived") toast.info(staffCopy.restoreStillArchived(reference));
      else toast.error(staffCopy.restoreUnresolved(reference));
      return false;
    }
  }
  async function archiveItem(id: TicketId) {
    if (!selected || selected._id !== id) return;
    const live = currentNotices();
    await operations.archive(await afterHeldReply(selected, true), false, live);
  }
  return { busy, moveItem, restoreItem, archiveItem, afterHeldReply };
}
