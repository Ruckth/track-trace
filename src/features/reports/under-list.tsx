import { ChevronRight, FileText } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import type { Id } from "@convex/_generated/dataModel";
import { Disclosure } from "@/components/ui/disclosure";
import { NewsList } from "@/features/news/customer-news";
import { CustomerArchiveList } from "@/features/tickets/customer-archive";
import { APP_PATHS } from "@/lib/app-routes";
import { useI18n } from "@/lib/i18n";
import { monthYear } from "../../../shared/customer-report";
import { useMyReports } from "./adapters/convex";
import { useReportCopy } from "./report-copy";

function ReportLinks({ projectId }: { projectId: Id<"projects"> | undefined }) {
  const reports = useMyReports(projectId);
  const copy = useReportCopy();
  const { language } = useI18n();
  const router = useRouter();
  if (!reports?.length) return null;
  const open = (id: string) => void router.navigate({
    to: APP_PATHS.customerHome, search: { ...router.state.location.search, page: id },
    state: previous => ({ ...previous, workspaceReportPushed: true }),
  });
  return <Disclosure icon={<FileText aria-hidden />} title={`${copy.list} (${reports.length})`} className="border-t px-1 pt-1">
    <ul className="divide-y">{reports.map(report => <li key={report.id}>
      <button type="button" className="flex min-h-control w-full items-center gap-2 text-start text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => open(report.id)}>
        <span className="min-w-0 flex-1">{monthYear(report.month, language)}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>)}</ul>
  </Disclosure>;
}

/** Under the customer's list: the news, the monthly reports, then what they archived. */
export function UnderList({ projectId }: { projectId: Id<"projects"> | undefined }) {
  return <>
    <NewsList projectId={projectId} />
    <ReportLinks projectId={projectId} />
    <CustomerArchiveList projectId={projectId} />
  </>;
}
