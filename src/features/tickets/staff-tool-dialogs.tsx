import { lazy, Suspense, useRef, type ComponentProps } from "react";
import { NewProjectDialog } from "@/components/project-dialogs";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { useRoutingSettings } from "@/features/routing/adapters/convex";
import { useRoutingCopy } from "@/features/routing/routing-copy";
import { ShopDialog } from "@/features/shop/shop-entry";
import { useT3Proof } from "@/features/t3/adapters/connection";
import { useI18n } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import type { useCurrentProject } from "@/components/project-controls";
import type { ProjectTool } from "./staff-workspace-navigation";

const StaffReports = lazy(() => import("@/features/reports/staff-reports").then(module => ({ default: module.StaffReports })));
const NewsPage = lazy(() => import("@/features/news/news-page").then(module => ({ default: module.NewsPage })));
const ReadyAnswersDialog = lazy(() => import("@/features/line/ready-answers-dialog").then(module => ({ default: module.ReadyAnswersDialog })));
const LineSettings = lazy(() => import("@/features/line/line-settings").then(module => ({ default: module.LineSettings })));
const ConnectT3Code = lazy(() => import("@/features/t3/connect-t3-code").then(module => ({ default: module.ConnectT3Code })));
const RoutingWorkspace = lazy(() => import("@/features/routing/routing-workspace").then(module => ({ default: module.RoutingWorkspace })));
const StaffHealth = lazy(() => import("@/features/operations/staff-health").then(module => ({ default: module.StaffHealth })));
const Customers = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.CustomersDialog })));
const TeamAdministration = lazy(() => import("@/components/account-dialogs").then(module => ({ default: module.TeamAdministration })));

/** Everything the staff More menu, the header and the settings addresses open over the workspace. */
export function StaffToolDialogs({ viewer, project, tool, closeTool, legacyToolsEnabled, lineEnabled, t3Settings, onT3Settings, lineSettings, onLineSettings, lineNotice,
  health, onHealth, shop, onShop, onCreateTicket, firstCustomer, showCustomerTickets, openTicket, onProjectCreated }: {
  viewer: { staffId: string; role: "owner" | "staff" };
  project: ReturnType<typeof useCurrentProject>["current"];
  tool: ProjectTool | null;
  closeTool: () => void;
  legacyToolsEnabled: boolean;
  lineEnabled: boolean;
  t3Settings: boolean;
  onT3Settings?: (open: boolean) => void;
  lineSettings?: { bot?: string };
  onLineSettings?: (open: boolean, bot?: string) => void;
  /** The notice that a reminder in the inbox opened the LINE page for. */
  lineNotice?: string;
  health: boolean;
  onHealth: (open: boolean) => void;
  shop: boolean;
  onShop?: (open: boolean) => void;
  onCreateTicket?: () => void;
  /** The customer whose page opens instead of their list. */
  firstCustomer?: string;
  showCustomerTickets: (id: string) => void;
  openTicket: (id: Id<"tickets">) => void;
  onProjectCreated: ComponentProps<typeof NewProjectDialog>["onCreated"];
}) {
  // Kept out of the React Compiler, like the workspace these dialogs belong to.
  "use no memo";
  const { t } = useI18n();
  const routingCopy = useRoutingCopy();
  const owner = viewer.role === "owner";
  const requestT3Proof = useT3Proof();
  const routing = useRoutingSettings(tool === "routing" ? project?._id : undefined);
  const mayCloseRouting = useRef<() => Promise<boolean>>(null);
  const toolLoading = <Loading />;
  return <>
    {t3Settings && <Dialog open onOpenChange={() => onT3Settings?.(false)} title={t("connectT3")}>
      <Suspense fallback={toolLoading}><ConnectT3Code key={viewer.staffId} requestProof={requestT3Proof} /></Suspense>
    </Dialog>}
    <ShopDialog key={viewer.staffId} open={shop} staffId={viewer.staffId} onClose={() => onShop?.(false)}
      onCreateTicket={onCreateTicket} />
    {legacyToolsEnabled && <Dialog open={health} onOpenChange={onHealth} title={t("healthTitle")} description={t("healthDescription")}>
      {health && <Suspense fallback={toolLoading}><StaffHealth /></Suspense>}
    </Dialog>}
    {lineEnabled && lineSettings && project && <Dialog open onOpenChange={() => onLineSettings?.(false)} title="LINE" mobileFullScreen>
      <Suspense fallback={toolLoading}>
        <LineSettings key={project._id} project={project} selected={lineSettings.bot} notice={lineNotice} owner={owner}
          onSelect={bot => onLineSettings?.(true, bot)} />
      </Suspense>
    </Dialog>}
    {tool === "routing" && project && routing !== null && <Dialog open onOpenChange={async () => { if (await (mayCloseRouting.current?.() ?? true)) closeTool(); }} title={routingCopy.routing} mobileFullScreen>
      {routing === undefined ? toolLoading : <Suspense fallback={toolLoading}>
        <RoutingWorkspace key={project._id} projectId={project._id} settings={routing} mayClose={mayCloseRouting} openTicket={id => {
          closeTool();
          openTicket(id);
        }} />
      </Suspense>}
    </Dialog>}
    {owner && legacyToolsEnabled && <NewProjectDialog open={tool === "project"} onOpenChange={closeTool} onCreated={onProjectCreated} />}
    {tool === "answers" && project && <Suspense><ReadyAnswersDialog project={project} close={closeTool} /></Suspense>}
    {tool === "reports" && project && <Suspense><StaffReports project={project} close={closeTool} /></Suspense>}
    {tool === "news" && project && <Suspense><NewsPage project={project} close={closeTool} /></Suspense>}
    {tool === "members" && project && <Suspense><Customers project={project} owner={owner} first={firstCustomer} close={closeTool}
      showTickets={id => { closeTool(); showCustomerTickets(id); }} openTicket={id => { closeTool(); openTicket(id); }} /></Suspense>}
    {owner && tool === "team" && <Dialog open onOpenChange={closeTool} title={t("teamTitle")} description={t("teamDescription")}>
      <Suspense fallback={toolLoading}><TeamAdministration ownerStaffId={viewer.staffId} /></Suspense>
    </Dialog>}
  </>;
}
