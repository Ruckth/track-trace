import { Suspense, useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";
import { toast } from "sonner";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { statusMeta } from "@/components/ticket-status";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { forgetAnswersOf } from "@/features/questions/answers-given";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { archiveFailureDisposition, archiveReadDisposition } from "./customer-archive-recovery";
import { useCustomerArchiveAdapter } from "./adapter";
import { currentNotices, UNDO_MS } from "./operation-notices";
import { preloadTicketDetail, TicketDetailPanel, type DetailNavigation } from "./ticket-detail-panel";

const AnswerView = lazyWithPreload(() => import("@/features/questions/answer-view").then(module => module.AnswerView));
export const preloadAnswerView = AnswerView.preload;
/** What opening an issue needs. The list asks for it once it is on screen. */
export function preloadCustomerTicket() {
  void preloadTicketDetail();
  void preloadAnswerView();
}

export function CustomerTicketDialog(props: DetailNavigation & {
  ticket: Ticket | null | undefined;
  ticketId: string | null;
  /** Set while a question set is being answered; it takes the detail's place. */
  answer?: Omit<ComponentProps<typeof AnswerView>, "ticket">;
}) {
  const { t } = useI18n();
  const { archive, restore } = useCustomerArchiveAdapter();
  const [target, setTarget] = useState<{ ticket: Ticket; failure?: unknown }>();
  const navigation = useRef(props);
  navigation.current = props;
  const unresolved = useRef(new Map<Ticket["_id"], number>());
  useEffect(() => {
    setTarget(current => current?.ticket._id === props.ticketId ? current : undefined);
  }, [props.ticketId]);

  /** It leaves the list at once. The notice brings it back, and so does the archive under the list. */
  function archived(ticket: Ticket, version: number, live: () => boolean) {
    unresolved.current.delete(ticket._id);
    forgetAnswersOf(ticket._id);
    setTarget(undefined);
    if (navigation.current.ticketId === ticket._id) navigation.current.onClose();
    if (!live()) return;
    const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
    toast.success(t("archivedFromList", { ticket: number }), { duration: UNDO_MS, action: { label: t("undo"), onClick: () => {
      void restore({ id: ticket._id, expectedVersion: version }).then(
        () => { if (live()) toast.success(`${number} · ${t("ticketRestored")}`); },
        error => { if (live()) toast.error(localizeError(error, t)); });
    } } });
  }

  /** Only a result that is not certain needs the dialog. */
  async function archiveNow(ticket: Ticket) {
    if (unresolved.current.has(ticket._id)) { setTarget({ ticket }); return; }
    const live = currentNotices();
    try { archived(ticket, (await archive({ id: ticket._id, expectedVersion: ticket.version })).version, live); }
    catch (failure) { if (navigation.current.ticketId === ticket._id) setTarget({ ticket, failure }); }
  }

  return <>
    {props.answer && props.ticket ? <Suspense fallback={<Loading rows={3} />}><AnswerView {...props.answer} ticket={props.ticket} /></Suspense>
      : <TicketDetailPanel {...props} role="customer" onArchiveRequest={archiveNow} />}
    {target && props.ticketId === target.ticket._id && <CustomerArchive key={target.ticket._id} ticket={target.ticket} failure={target.failure}
      unresolvedVersion={unresolved.current.get(target.ticket._id)} onUncertain={version => {
        if (version === undefined) unresolved.current.delete(target.ticket._id);
        else unresolved.current.set(target.ticket._id, version);
      }} onCancel={() => setTarget(undefined)} onArchived={(version, live) => archived(target.ticket, version, live)} />}
  </>;
}

type ArchivePrompt =
  | { state: "ready"; version: number; title: string; status: Ticket["status"]; updatedAt: number; reviewed?: "retry" | "review"; error?: string }
  | { state: "unknown" | "conflict" | "unavailable" | "archived"; version: number };

/** What to do when archiving did not simply work: look at the issue again, then confirm. */
function CustomerArchive({ ticket, failure, unresolvedVersion, onUncertain, onCancel, onArchived }: {
  ticket: Ticket; failure?: unknown; unresolvedVersion?: number; onUncertain: (version: number | undefined) => void;
  onCancel: () => void; onArchived: (version: number, live: () => boolean) => void;
}) {
  const { t, formatDate } = useI18n();
  const { archive, read } = useCustomerArchiveAdapter();
  const [prompt, setPrompt] = useState<ArchivePrompt>(unresolvedVersion === undefined ? {
    state: "ready", version: ticket.version, title: ticket.title, status: ticket.status, updatedAt: ticket.updatedAt,
  } : { state: "unknown", version: unresolvedVersion });
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const action = t("archiveTicketAction");
  const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);

  async function refresh(state: "unknown" | "conflict", version: number) {
    try {
      const latest = await read(ticket._id, ticket.projectId);
      const outcome = archiveReadDisposition(latest, version);
      if (outcome === "archived" && latest) {
        onUncertain(undefined);
        forgetAnswersOf(ticket._id);
        setPrompt({ state: "archived", version: latest.version });
      } else if ((outcome === "review" || outcome === "retry") && latest?.lifecycle === "active") {
        onUncertain(undefined);
        setPrompt({ state: "ready", version: latest.version, title: latest.title, status: latest.status, updatedAt: latest.updatedAt, reviewed: outcome });
      } else {
        setPrompt({ state, version });
      }
    } catch {
      setPrompt({ state, version });
    }
  }

  async function confirm() {
    if (working.current || prompt.state === "unavailable") return;
    working.current = true;
    const live = currentNotices();
    if (prompt.state === "archived") {
      // Who archived it is not known here, so no Undo is promised.
      onArchived(prompt.version, () => false);
      return;
    }
    setBusy(true);
    try {
      if (prompt.state !== "ready") {
        await refresh(prompt.state, prompt.version);
        return;
      }
      onArchived((await archive({ id: ticket._id, expectedVersion: prompt.version })).version, live);
    } catch (error) { await recover(error); }
    finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function recover(error: unknown) {
    const disposition = archiveFailureDisposition(error);
    if (disposition === "conflict") await refresh("conflict", prompt.version);
    else if (disposition === "unavailable") {
      setPrompt({ state: "unavailable", version: prompt.version });
    } else if (disposition === "rejected" && prompt.state === "ready") {
      setPrompt({ ...prompt, error: localizeError(error, t) });
    } else {
      onUncertain(prompt.version);
      await refresh("unknown", prompt.version);
    }
  }

  const begin = useEffectEvent(() => {
    if (failure === undefined || working.current) return;
    working.current = true;
    setBusy(true);
    void recover(failure).finally(() => { working.current = false; setBusy(false); });
  });
  useEffect(() => { begin(); }, []);

  const checkAgain = prompt.state === "unknown" || prompt.state === "conflict";
  return <AlertDialog open onOpenChange={open => { if (!open) onCancel(); }} title={action}
    description={t("archiveTicketDescription")}
    confirmLabel={busy ? (checkAgain ? t("syncing") : t("archiving"))
      : prompt.state === "archived" ? t("detailBack") : checkAgain ? t("statusCheckAgain") : action}
    keepOpen busy={busy} confirmDisabled={prompt.state === "unavailable"} onConfirm={() => { void confirm(); }}>
    {prompt.state === "ready" && prompt.reviewed && <div className="mt-3 space-y-1 text-sm">
      <p>{prompt.reviewed === "retry" ? t("archiveRetryTicket") : t("archiveReviewTicket")}</p>
      <p className="break-words font-medium">{number} · {prompt.title}</p>
      <p>{t(statusMeta(prompt.status).labelKey)} · {t("updatedOn", { date: formatDate(prompt.updatedAt) })}</p>
    </div>}
    {prompt.state === "ready" && prompt.error && <Notice className="mt-3">{prompt.error}</Notice>}
    {prompt.state === "archived" && <Notice tone="success" className="mt-3">{t("archivedTicketNotice")}</Notice>}
    {prompt.state === "unknown" && <Notice tone="warning" className="mt-3">{t("archiveUnknownTicket")}</Notice>}
    {prompt.state === "conflict" && <Notice tone="warning" className="mt-3">{t("archiveChangedTicket")}</Notice>}
    {prompt.state === "unavailable" && <Notice className="mt-3">{t("ticketMissing")}</Notice>}
  </AlertDialog>;
}
