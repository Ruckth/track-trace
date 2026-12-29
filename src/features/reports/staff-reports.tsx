import { useEffect, useRef, useState, type FormEvent } from "react";
import { ConvexError } from "convex/values";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Loading } from "@/components/ui/loading";
import { Rows, Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { useSecondsLeft } from "@/lib/held-action";
import { closingCopy } from "@/features/tickets/closing-copy";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import { monthYear, REPORT_LINE_LENGTH, usualTime, type ReportLocale } from "../../../shared/customer-report";
import { shortDay } from "../../../shared/planned-day";
import { useStaffReportActions, useStaffReports, type StaffReport } from "./adapters/convex";
import { useStaffReportCopy } from "./staff-report-copy";

/** One press at a time. What went wrong is said in a few words. */
function useRun() {
  const copy = useStaffReportCopy();
  const [busy, setBusy] = useState<string>();
  const running = useRef(false);
  return {
    busy,
    run(key: string, work: () => Promise<unknown>) {
      if (running.current) return;
      running.current = true;
      setBusy(key);
      void work().catch(error => {
        const code = error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
        toast.error((code && copy.errors[code]) || copy.failed);
      }).finally(() => {
        running.current = false;
        setBusy(undefined);
      });
    },
  };
}

function Lines({ report, close }: { report: StaffReport; close: () => void }) {
  const copy = useStaffReportCopy();
  const { language } = useI18n();
  const { edit } = useStaffReportActions();
  const { busy, run } = useRun();
  const [lines, setLines] = useState(report.lines);
  const order: ReportLocale[] = language === "th" ? ["th", "en"] : ["en", "th"];
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector("textarea")?.focus(); }, []);
  return <form ref={form} className="grid gap-2" onSubmit={(event: FormEvent) => {
    event.preventDefault();
    run("save", async () => {
      await edit({ id: report.id, lines });
      close();
    });
  }}>
    {order.flatMap(locale => lines[locale].map((line, index) => <Field key={`${locale}${index}`}
      label={(locale === "th" ? copy.lineTh : copy.lineEn)(index + 1)}>
      <Textarea grow lang={locale} maxLength={REPORT_LINE_LENGTH} value={line}
        onChange={event => setLines(old => ({ ...old, [locale]: old[locale].map((item, at) => at === index ? event.target.value : item) }))} />
    </Field>))}
    <div className="flex justify-end gap-2">
      <Button type="button" size="sm" variant="outline" onClick={close}>{copy.cancel}</Button>
      <Button type="submit" size="sm" busy={busy === "save"}>{copy.save}</Button>
    </div>
  </form>;
}

function Entry({ reference, title, note }: { reference: string; title: string; note?: string }) {
  return <li className="py-1 text-xs [overflow-wrap:anywhere]">
    <p>{reference} · {title}</p>
    {note && <p className="text-muted-foreground">{note}</p>}
  </li>;
}

/** The fixed and the open Tickets the customer will read. */
function Saved({ report }: { report: StaffReport }) {
  const copy = useStaffReportCopy();
  const { language } = useI18n();
  return <Disclosure title={<span className="text-xs">{copy.list(report.fixed + report.open)}</span>} className="[&>summary]:min-h-control-sm" bodyClassName="space-y-1 pb-1">
    <p className="text-xs font-medium">{copy.fixed} ({report.fixed})</p>
    <ul>{report.fixedList.map(issue => <Entry key={issue.reference} reference={issue.reference} title={issue.title}
      note={[issue.line, issue.version && closingCopy[language].closingVersion(issue.version)].filter(Boolean).join(" · ") || undefined} />)}</ul>
    <p className="text-xs font-medium">{copy.open} ({report.open})</p>
    {report.open ? <ul>{report.openList.map(issue => <Entry key={issue.reference} reference={issue.reference} title={issue.title}
      note={issue.plannedFor === undefined ? undefined : copy.planned(shortDay(issue.plannedFor, language))} />)}</ul>
      : <p className="text-xs text-muted-foreground">{copy.nothingOpen}</p>}
  </Disclosure>;
}

function Row({ project, report, alone, editing, setEditing }: {
  project: ProjectSummary; report: StaffReport; editing: boolean; setEditing: (editing: boolean) => void;
  /** It was sent by itself, so its own Undo stands here. */
  alone: boolean;
}) {
  const copy = useStaffReportCopy();
  const { language, formatDate } = useI18n();
  const { send, skip, restore, remake } = useStaffReportActions();
  const { busy, run } = useRun();
  const draft = report.state === "draft";
  const going = draft || report.state === "ready";
  return <li className="space-y-1 py-2">
    <p className="text-sm font-medium [overflow-wrap:anywhere]">{report.customer}</p>
    <p className="text-xs text-muted-foreground">{copy.numbers(report.fixed, report.open, usualTime(report.usualFixMs ?? 0, language))}</p>
    {editing && draft ? <Lines report={report} close={() => setEditing(false)} /> : going
      && <div className="text-sm [overflow-wrap:anywhere]">{report.lines[language].map((line, index) => line && <p key={index}>{line}</p>)}</div>}
    {going && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{report.chats.length ? copy.line(report.chats.join(", ")) : copy.noLine}</p>}
    {report.state === "sent" && <p className="text-xs text-muted-foreground">{copy.sent(report.sentBy, formatDate(report.sentAt!))}</p>}
    {report.tellAt !== undefined && <p className="text-xs">{copy.lineAt(formatDate(report.tellAt))}</p>}
    {report.refused && <p className="text-xs font-medium text-tone-amber">{copy.refused}</p>}
    {draft && report.blocked && <p className="text-xs font-medium text-tone-amber">{copy.blocked}</p>}
    <Saved report={report} />
    {draft && !editing && <div className="flex flex-wrap items-center justify-end gap-2">
      <Button type="button" size="sm" variant="text" busy={busy === "skip"} onClick={() => run("skip", () => skip({ id: report.id }))}>{copy.skip}</Button>
      <Button type="button" size="sm" variant="text" busy={busy === "remake"} onClick={() => run("remake", async () => {
        toast.info(await remake({ id: report.id }) ? copy.remade : copy.gone);
      })}>{copy.remake}</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>{copy.edit}</Button>
      {!report.blocked && <Button type="button" size="sm" variant="outline" busy={busy === "send"} aria-label={copy.sendTo(report.customer)}
        onClick={() => run("send", () => send({ projectId: project._id, id: report.id }))}>{copy.send}</Button>}
    </div>}
    {alone && <div className="flex justify-end"><Waiting reports={[report]} /></div>}
    {report.state === "skipped" && <div className="flex items-center justify-end gap-2">
      <span className="me-auto text-xs text-muted-foreground">{copy.skipped}</span>
      <Button type="button" size="sm" variant="outline" busy={busy === "restore"} onClick={() => run("restore", () => restore({ id: report.id }))}>{copy.restore}</Button>
    </div>}
  </li>;
}

/** What waits to go, and the way to take it back. */
function Waiting({ reports }: { reports: StaffReport[] }) {
  const copy = useStaffReportCopy();
  const { undo } = useStaffReportActions();
  const { busy, run } = useRun();
  const sendAt = reports[0].sendAt ?? 0;
  const seconds = useSecondsLeft(sendAt);
  const button = useRef<HTMLButtonElement>(null);
  // The button that sent has just gone.
  useEffect(() => { button.current?.focus(); }, []);
  return <div className="flex items-center gap-2">
    <span className="text-xs tabular-nums" role="status">{sendAt <= Date.now() ? copy.sending : copy.sendsIn(seconds)}</span>
    <Button ref={button} type="button" size="sm" variant="outline" busy={busy === "undo"}
      onClick={() => run("undo", () => undo({ press: reports[0].press! }))}>{copy.undo}</Button>
  </div>;
}

function Month({ project, month, reports }: { project: ProjectSummary; month: number; reports: StaffReport[] }) {
  const copy = useStaffReportCopy();
  const { language } = useI18n();
  const { sendAll } = useStaffReportActions();
  const { busy, run } = useRun();
  const [editing, setEditing] = useState<string>();
  // A draft that was held back waits for Make again.
  const drafts = reports.filter(report => report.state === "draft" && !report.blocked);
  // What one press holds waits, and is taken back, together.
  const ready = reports.filter(report => report.state === "ready");
  const presses = [...new Set(ready.map(report => report.press))].map(press => ready.filter(report => report.press === press));
  const together = presses.filter(group => group.length > 1);
  return <Section as="section" className="space-y-1">
    <div className="flex min-h-button flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{monthYear(month, language)}</h3>
      {together.length ? together.map(group => <Waiting key={group[0].press} reports={group} />)
        // A change still open would not be in what goes.
        : drafts.length > 0 && <Button type="button" size="sm" busy={busy === "all"} disabled={editing !== undefined}
          onClick={() => run("all", () => sendAll({ projectId: project._id, month }))}>{copy.sendAll(drafts.length)}</Button>}
    </div>
    <Rows className="border-b-0">{reports.map(report => <Row key={report.id} project={project} report={report}
      alone={presses.some(group => group.length === 1 && group[0].id === report.id)}
      editing={editing === report.id} setEditing={open => setEditing(open ? report.id : undefined)} />)}</Rows>
  </Section>;
}

/** The Project's monthly reports, newest month first. */
export function StaffReports({ project, close }: { project: ProjectSummary; close: () => void }) {
  const copy = useStaffReportCopy();
  const reports = useStaffReports(project._id);
  const months = [...new Set(reports?.map(report => report.month))];
  return <Dialog open onOpenChange={close} title={copy.title} description={`${project.name} (${project.key})`} mobileFullScreen>
    {!reports ? <Loading rows={3} /> : !reports.length ? <EmptyState icon={FileText} title={copy.none} />
      : <div className="grid gap-4">{months.map(month => <Month key={month} project={project} month={month}
        reports={reports.filter(report => report.month === month)} />)}</div>}
  </Dialog>;
}
