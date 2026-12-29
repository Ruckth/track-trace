import { useEffect, type ReactNode } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { APP_PATHS } from "@/lib/app-routes";
import { closingCopy } from "@/features/tickets/closing-copy";
import { useI18n } from "@/lib/i18n";
import { monthYear, REPORT_FIXED_LIST, REPORT_OPEN_LIST, usualTime } from "../../../shared/customer-report";
import { bangkokDay, shortDay } from "../../../shared/planned-day";
import { useMyReport, type MyReport } from "./adapters/convex";
import { useReportCopy } from "./report-copy";

/** A4, black on white, the page's number where the browser can print one. */
const PRINT = `
@page { size: A4; margin: 16mm 16mm 18mm; @bottom-right { content: counter(page) " / " counter(pages); font: 9pt sans-serif; } }
@media print {
  html, body { background: #fff !important; }
  [data-report] { max-width: none; padding: 0; }
  [data-report] * { color: #000 !important; border-color: #bbb !important; }
  [data-report] li, [data-report] dl { break-inside: avoid; }
  [data-report] h2 { break-after: avoid; }
  [data-sonner-toaster] { display: none !important; }
}
`;

function Issues({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const copy = useReportCopy();
  return <section className="space-y-1">
    <h2 className="font-semibold">{title} ({count})</h2>
    {children}
    {!count && <p className="text-sm text-muted-foreground">{copy.noneOpen}</p>}
  </section>;
}

function Issue({ title, meta, line }: { title: string; meta: string; line?: string }) {
  return <li className="py-1.5 [overflow-wrap:anywhere]">
    <p className="text-sm font-medium">{title}</p>
    <p className="text-xs text-muted-foreground">{meta}</p>
    {line && <p className="text-sm">{line}</p>}
  </li>;
}

function Page({ report }: { report: MyReport }) {
  const copy = useReportCopy();
  const { language } = useI18n();
  const title = copy.title(monthYear(report.month, language));
  // A saved PDF takes its file name from the page's title.
  useEffect(() => {
    const before = document.title;
    document.title = `${report.project.key} ${title}`;
    return () => { document.title = before; };
  }, [report.project.key, title]);
  const numbers = [[copy.fixed, report.fixed], [copy.open, report.open], [copy.usual, usualTime(report.usualFixMs ?? 0, language)]] as const;
  return <article className="space-y-4">
    <header>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{report.project.name} · {report.customer}</p>
    </header>
    <div className="space-y-1 [overflow-wrap:anywhere]">{report.lines[language].map((line, index) => line && <p key={index}>{line}</p>)}</div>
    <dl className="grid grid-cols-3 gap-2 border-y py-2">
      {numbers.map(([label, value]) => <div key={label} className="flex flex-col-reverse justify-end">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-xl font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <Issues title={copy.fixedIssues} count={report.fixed}>
      <ul className="divide-y">{report.fixedList.map(issue => <Issue key={issue.reference} title={issue.title} line={issue.line}
        meta={[issue.reference, shortDay(bangkokDay(issue.at), language), issue.version && closingCopy[language].closingVersion(issue.version)].filter(Boolean).join(" · ")} />)}</ul>
      {report.fixed > REPORT_FIXED_LIST && <p className="text-sm">{copy.more(report.fixed - REPORT_FIXED_LIST)}</p>}
    </Issues>
    <Issues title={copy.open} count={report.open}>
      <ul className="divide-y">{report.openList.map(issue => <Issue key={issue.reference} title={issue.title}
        meta={[issue.reference, issue.plannedFor !== undefined && copy.planned(shortDay(issue.plannedFor, language))].filter(Boolean).join(" · ")} />)}</ul>
      {report.open > REPORT_OPEN_LIST && <p className="text-sm">{copy.more(report.open - REPORT_OPEN_LIST)}</p>}
    </Issues>
  </article>;
}

/** One report, made to be printed or saved as PDF. */
export function CustomerReport({ id }: { id: string }) {
  const report = useMyReport(id);
  const copy = useReportCopy();
  const router = useRouter();
  // Opened from the list, Back returns there. Opened from LINE, it goes to the issues of its Project.
  const back = () => router.state.location.state.workspaceReportPushed ? router.history.back()
    : void router.navigate({ to: APP_PATHS.customerHome, search: report ? { project: report.project.key } : {}, replace: true });
  return <main data-report className="mx-auto w-full max-w-2xl space-y-4 px-3 py-3">
    <style>{PRINT}</style>
    <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
      <Button type="button" variant="ghost" size="sm" onClick={back}><ArrowLeft aria-hidden />{copy.back}</Button>
      {report && <Button type="button" size="sm" onClick={() => window.print()}><Printer aria-hidden />{copy.print}</Button>}
    </div>
    {report === undefined ? <Loading rows={4} /> : report === null ? <EmptyState icon={Printer} title={copy.gone} /> : <Page report={report} />}
  </main>;
}
