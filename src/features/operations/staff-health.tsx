import { useId, useRef, useState } from "react";
import { CircleCheck, CircleMinus, CircleSlash, Clock3, RotateCcw, ShieldAlert, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { Rows } from "@/components/ui/section";
import { APP_PATHS } from "@/lib/app-routes";
import { localizeError, useI18n, useCopy } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { cn } from "@/lib/utils";
import { useHealth, useJobDiagnostics } from "./adapters/health";

import { healthKinds, stateTotals } from "./health-totals";

const kinds = { cancellation: "healthCancellation", intent_expiry: "healthExpiry", ticket_purge: "healthPurge" } as const;
/** The open pictures of LINE groups are named here, so the first screen does not carry the words. */
const ownKinds = { en: { chat_pictures: "LINE pictures" }, th: { chat_pictures: "รูปใน LINE" } };
const kindName = (kind: keyof typeof kinds | "chat_pictures", t: ReturnType<typeof useI18n>["t"], own: typeof ownKinds.en) => kind === "chat_pictures" ? own[kind] : t(kinds[kind]);
const states = { pending: "healthPending", running: "healthRunning", completed: "healthCompleted", failed: "healthFailed", superseded: "healthSuperseded" } as const;
const outcomes = { deleted: "healthDeleted", absent_verified: "healthDeleted", failed_retryable: "healthRetry", failed_permanent: "healthPermanent",
  unknown: "healthUnknown", not_configured: "healthNotConfigured", ownership_conflict: "healthConflict" } as const;
const diagnosticViews = [
  { value: "failed", labelKey: "healthFailed" },
  { value: "pending", labelKey: "healthPending" },
  { value: "expired", labelKey: "healthExpired" },
] as const;

export function StaffHealth() {
  const { t, formatDate } = useI18n();
  const s = useStaffCopy();
  const own = useCopy(ownKinds);
  const health = useHealth();
  const expired = useJobDiagnostics("expired");
  const [view, setView] = useState<"failed" | "pending" | "expired">("failed");
  const currentView = diagnosticViews.find(option => option.value === view) ?? diagnosticViews[0];
  const counts = useId();
  if (!health || expired.status === "LoadingFirstPage") return <Loading />;
  const totals = stateTotals(health.counts);
  const { storage, mediaCleanupEnabled } = health.configuration;
  // Storage is Configured or Missing; cleanup is an intentional switch, Enabled or Disabled.
  const rows = [
    { label: s.storageLabel, ok: storage, state: storage ? s.configured : s.missing, effect: s.storageEffect(storage), Icon: storage ? CircleCheck : CircleSlash },
    { label: s.cleanupLabel, ok: mediaCleanupEnabled, state: mediaCleanupEnabled ? s.enabled : s.disabled, effect: s.cleanupEffect(mediaCleanupEnabled), Icon: mediaCleanupEnabled ? CircleCheck : CircleMinus, intentional: true },
  ];
  const setup = rows.filter(row => !row.ok && !row.intentional);
  const stuck = expired.results.length;
  const summary = [setup.length > 0 && s.healthSetup(setup.length), totals.failed > 0 && s.healthFailedJobs(totals.failed), stuck > 0 && s.healthStuckJobs(stuck, expired.status !== "Exhausted")].filter(Boolean);
  const SummaryIcon = summary.length ? TriangleAlert : CircleCheck;
  return <section className="space-y-3">
    <div className="flex items-start gap-2 text-sm">
      <SummaryIcon aria-hidden className={cn("mt-1 size-4 shrink-0", summary.length ? "text-tone-amber" : "text-tone-emerald")} />
      <div className="min-w-0">
        <h3 className="text-base font-semibold leading-6">{summary.join(" · ") || s.healthOk}</h3>
        {setup.map(row => <p key={row.label}>{s.healthMissing(row.label)} {row.effect}</p>)}
        {!summary.length && <p className="text-muted-foreground">{s.healthOkHint}</p>}
      </div>
    </div>
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
      {mediaCleanupEnabled ? <CircleCheck aria-hidden className="size-4" /> : <CircleMinus aria-hidden className="size-4" />}
      <strong>{s.cleanupLabel}</strong>
      <span className="text-muted-foreground">{mediaCleanupEnabled ? s.enabled : s.disabled}</span>
    </p>
    <Segmented fill label={t("healthDiagnosticView")} value={view} onChange={setView}
      options={diagnosticViews.map(({ value, labelKey }) => ({ value, label: value === "expired" ? t(labelKey) : s.viewCount(t(labelKey), totals[value]) }))} />
    <h3 className="sr-only">{view === "expired" ? t(currentView.labelKey) : s.viewCount(t(currentView.labelKey), totals[view])}</h3>
    <JobDiagnostics key={view} view={view} />
    <Disclosure className="border-t" title={t("healthConfiguration")}>
      <Rows as="dl" className="text-sm">
        {rows.map(row =>
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-1.5" key={row.label}>
            <dt className="min-w-0 leading-5">{row.label}</dt>
            <dd className="shrink-0"><Chip tone={row.ok ? "emerald" : row.intentional ? "neutral" : "amber"} icon={row.Icon}>{row.state}</Chip></dd>
            <dd className="basis-full text-xs leading-4 text-muted-foreground">{row.effect}</dd>
          </div>)}
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-1.5">
          <dt className="min-w-0 leading-5">{t("healthOldest")}</dt>
          <dd className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums sm:text-sm"><Clock3 aria-hidden className="size-3.5 shrink-0" />
            {health.oldestPendingAt === null ? t("healthNone") : formatDate(health.oldestPendingAt)}</dd>
        </div>
      </Rows>
      <p className="mt-1.5 text-xs text-muted-foreground">{s.configurationOnly}</p>
    </Disclosure>
    <Disclosure className="border-t" title={t("healthCounts")}>
      {/* A table from `md` (enough width for six columns in EN and TH); below it each kind
          becomes a compact row of labelled counts. Explicit roles
          keep table semantics through the display change. */}
      <div className="overflow-x-auto">
        <table role="table" aria-labelledby={counts} className="relative block w-full text-sm md:table">
          <caption id={counts} className="sr-only">{t("healthCounts")}</caption>
          <thead role="rowgroup" className="sr-only md:not-sr-only md:table-header-group">
            <tr role="row">
              <th role="columnheader" scope="col" className="py-2 pe-2 ps-3 text-start align-bottom text-xs font-medium text-muted-foreground">{t("healthKind")}</th>
              {Object.values(states).map((label, index, all) => <th role="columnheader" scope="col" key={label}
                className={cn("py-2 text-end align-bottom text-xs font-medium leading-4 text-muted-foreground", index === all.length - 1 ? "ps-2 pe-3" : "px-2")}>{t(label)}</th>)}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block divide-y md:table-row-group md:divide-y-0">
            {healthKinds.map(kind => <tr role="row" key={kind}
              className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-3 py-2 md:table-row md:p-0">
              <th role="rowheader" scope="row" className="w-full pb-0.5 text-start text-[13px] font-semibold leading-5 md:w-auto md:border-t md:border-border md:py-2.5 md:pe-2 md:ps-3 md:text-sm md:font-medium">{kindName(kind, t, own)}</th>
              {Object.entries(states).map(([state, stateLabel], index, all) => {
                const value = health.counts[`${kind}:${state}`] ?? 0;
                const alert = state === "failed" && value > 0;
                const cell = cn(
                  "text-xs leading-4 text-muted-foreground max-md:inline-flex max-md:items-center max-md:gap-1.5 max-md:py-0.5 max-md:pe-2 md:table-cell md:border-t md:border-border md:py-2.5 md:text-end md:text-sm md:leading-5",
                  index === all.length - 1 ? "md:ps-2 md:pe-3" : "md:px-2",
                  alert && "font-semibold text-destructive",
                );
                return <td role="cell" key={state} className={cell}>
                  <span aria-hidden className="md:hidden">{t(stateLabel)}</span>
                  {alert && <ShieldAlert aria-hidden className="size-3.5 md:me-1 md:inline" />}
                  <span className={cn("font-semibold tabular-nums", value > 0 && !alert && "text-foreground")}>{value}</span>
                  {alert && <span className="ms-1 text-xs font-medium">{s.failedMark}</span>}
                </td>;
              })}
            </tr>)}
            <tr role="row" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-3 py-2 md:table-row md:p-0">
              <th role="rowheader" scope="row" className="w-full pb-0.5 text-start text-[13px] font-semibold leading-5 md:w-auto md:border-t-2 md:border-border md:py-2.5 md:pe-2 md:ps-3 md:text-sm">{s.total}</th>
              {Object.entries(states).map(([state, stateLabel], index, all) => {
                const value = totals[state as keyof typeof states];
                const alert = state === "failed" && value > 0;
                return <td role="cell" key={state} className={cn(
                  "text-xs font-semibold leading-4 max-md:inline-flex max-md:items-center max-md:gap-1.5 max-md:py-0.5 max-md:pe-2 md:table-cell md:border-t-2 md:border-border md:py-2.5 md:text-end md:text-sm md:leading-5",
                  index === all.length - 1 ? "md:ps-2 md:pe-3" : "md:px-2",
                  alert ? "text-destructive" : "text-foreground",
                )}>
                  <span aria-hidden className="md:hidden">{t(stateLabel)}</span>
                  <span className="tabular-nums">{value}</span>{alert && <span className="ms-1 text-xs font-medium">{s.failedMark}</span>}
                </td>;
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </Disclosure>
  </section>;
}

function JobDiagnostics({ view }: { view: "failed" | "pending" | "expired" }) {
  const { t, formatDate } = useI18n();
  const s = useStaffCopy();
  const own = useCopy(ownKinds);
  const jobs = useJobDiagnostics(view);
  const inFlight = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmPurge, setConfirmPurge] = useState<typeof jobs.results[number] | null>(null);
  async function requeue(job: typeof jobs.results[number], confirmed = false) {
    // A purge requeue can end restoration, so it always needs the in-app confirmation first.
    if (job.kind === "ticket_purge" && !confirmed) { setConfirmPurge(job); return; }
    const jobId = job.jobId;
    if (inFlight.current.has(jobId)) return;
    inFlight.current.add(jobId);
    setBusy(new Set(inFlight.current));
    try {
      if (await jobs.requeue({ jobId })) toast.success(t("healthRequeued"));
      else toast.error(t("healthRepairRequired"));
    }
    catch (error) { toast.error(localizeError(error, t)); }
    finally { inFlight.current.delete(jobId); setBusy(new Set(inFlight.current)); }
  }
  return <div className="space-y-2.5" aria-live="polite">
    <p className="text-xs leading-4 text-muted-foreground">{t("healthPageHint")}</p>
    {jobs.status === "LoadingFirstPage" ? <Loading label={s.loadingJobs} />
      : jobs.results.length === 0 ? <EmptyState icon={CircleCheck} title={s.emptyJobs[view]} />
      : <Rows>
      {jobs.results.map(job => <li key={job.jobId} className="flex flex-col gap-2.5 py-3 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="font-semibold leading-5 text-foreground">{kindName(job.kind, t, own)}</p>
            <Chip tone={job.state === "failed" ? "red" : "neutral"}>{t(states[job.state])}</Chip>
          </div>
          {job.ticket ? <p className="flex flex-wrap items-center gap-x-2 text-[13px] leading-5">
            <span className="font-mono">{s.purgeTicket(formatTicketNumber(job.ticket.ticketNumber, job.ticket.projectKey))}</span>
            <a className="text-primary underline-offset-4 hover:underline" href={`${APP_PATHS.staffHome}?${new URLSearchParams({ project: job.ticket.projectKey, ...(job.ticket.archived ? { filter: "archive" } : {}), ticket: job.ticket.id })}`}>
              {job.ticket.archived ? s.openArchived : t("viewTicket", { ticket: formatTicketNumber(job.ticket.ticketNumber, job.ticket.projectKey) })}
            </a>
          </p> : null}
          {job.lastOutcome ? <p className="text-[13px] leading-5 text-foreground">{t(outcomes[job.lastOutcome])}</p> : null}
          {job.purgeBlocked ? <p className="flex items-start gap-1.5 text-xs font-medium leading-4 text-destructive"><ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span>{t("healthPurgeBlocked")}</span></p> : null}
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs leading-4 text-muted-foreground tabular-nums">
            <span>{t("healthAttempt", { attempt: job.attempt, max: job.maxAttempts })}</span>
            {job.exhausted ? <span className="font-medium text-destructive">{t("healthExhausted")}</span> : null}
            <span>{t(view === "expired" ? "healthLeaseTime" : "healthAvailable", { date: formatDate(view === "expired" ? job.leaseExpiresAt! : job.availableAt) })}</span>
          </p>
        </div>
        {job.state === "failed" ? <Button busy={busy.has(job.jobId)} variant="outline" className="shrink-0 self-start" onClick={() => void requeue(job)}>
          <RotateCcw aria-hidden />{t("healthRequeue")}
        </Button> : null}
      </li>)}
    </Rows>}
    <AlertDialog open={confirmPurge !== null} onOpenChange={open => { if (!open) setConfirmPurge(null); }}
      title={s.requeuePurgeTitle} description={s.requeuePurgeBody} confirmLabel={s.requeuePurgeConfirm}
      onConfirm={() => { const job = confirmPurge; setConfirmPurge(null); if (job) void requeue(job, true); }} />
    {jobs.status !== "Exhausted" ? <Button variant="outline" disabled={jobs.status !== "CanLoadMore"} onClick={() => jobs.loadMore(25)}>{t("loadOlder")}</Button> : null}
  </div>;
}
