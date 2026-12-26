import { errorCode } from "../../../shared/errors";
import { DraftStrip } from "./draft-strip";
import { LanguageMenuGroup } from "@/components/language-menu";
import { ProjectSwitcher, useCurrentProject } from "@/components/project-controls";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { CustomerTicketWizard } from "./customer-ticket-wizard";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { Id } from "@convex/_generated/dataModel";
import { ChevronDown, ChevronRight, KeyRound, LogOut, PenLine, Plus, UserRound } from "lucide-react";
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspaceTicket } from "./adapter";
import { useQuestionCopy } from "@/features/questions/question-copy";
import { StatusPreference } from "@/features/questions/status-preference";
import { CustomerHome } from "./customer-home";
import { CustomerTicketDialog, preloadCustomerTicket } from "./customer-ticket-dialog";
import { preloadDraftFiles } from "./ticket-composer";
import { useComposer } from "./use-composer";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useMenuAction,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceNavigation } from "./use-workspace-navigation";

const CustomerAccount = lazy(() => import("@/components/account-dialogs").then(module => ({ default: module.CustomerAccount })));

const FileDrop = lazy(() => import("./file-drop").then(module => ({ default: module.FileDrop })));
const PageViewer = lazy(() => import("@/features/pages/page-viewer").then(module => ({ default: module.PageViewer })));

export function CustomerPortal({ viewer, onLogout }: {
  viewer: { customerId: string; username: string; displayName: string; email?: string | null; clerkManaged?: boolean; needsRecoveryCode: boolean }; onLogout: () => Promise<void>;
}) {
  const [accountOpen, setAccountOpen] = useState(false);
  const { t, language } = useI18n();
  const navigation = useWorkspaceNavigation("customer");
  const { ticket, project: requestedProject, selectProject: selectWorkspaceProject } = navigation;
  const canonicalizeProject = useCallback((key: string, replace: boolean) => {
    // Keep an invalid deep link visible until the customer closes its unavailable Ticket.
    if (replace && ticket && requestedProject && requestedProject !== key) return;
    selectWorkspaceProject(key, replace);
  }, [requestedProject, selectWorkspaceProject, ticket]);
  const { projects, current: project, select: selectProject } = useCurrentProject(navigation.project, canonicalizeProject);
  const composer = useComposer(project, onLogout);
  const { ask, prompt } = useConfirm();
  const words = useQuestionCopy();
  const { root: toolsMenuRoot, setTrigger: setToolsMenuTrigger, run: runToolsMenu } = useMenuAction();
  const projectId = project?._id;
  const matchesProject = Boolean(project && (!navigation.project || navigation.project === project.key));
  const workspaceTicket = useWorkspaceTicket(matchesProject ? ticket : null, projectId);
  const selected = projects === undefined || matchesProject ? workspaceTicket : null;
  const selectedId = selected?._id ?? null;
  const [replyTo, setReplyTo] = useState<Id<"tickets">>();
  const [visible, setVisible] = useState<{ projectId?: Id<"projects">; ids?: Id<"tickets">[] }>({});
  const setVisibleIds = useCallback((ids: Id<"tickets">[] | undefined) => setVisible({ projectId, ids }), [projectId]);
  const listed = visible.ids !== undefined;
  useEffect(() => {
    // Someone who already opened New issue waits for its file section, so that comes first.
    if (listed) void (composer.open ? preloadDraftFiles() : Promise.resolve()).then(preloadCustomerTicket);
  }, [listed, composer.open]);
  const previousSelection = useRef(ticket);
  const focusTicket = useRef<Id<"tickets"> | null>(null);
  if (selectedId) focusTicket.current = selectedId;
  const scrollOrigin = useRef<number | null>(null);
  useEffect(() => {
    const previous = previousSelection.current;
    previousSelection.current = ticket;
    if (!previous || ticket) return;
    const frame = requestAnimationFrame(() => {
      if (scrollOrigin.current !== null) window.scrollTo({ top: scrollOrigin.current, behavior: "instant" });
      scrollOrigin.current = null;
      // Filtering can close detail while focus remains in the search or filter controls.
      // Browser Back removes the focused panel; recover that lost focus only.
      if (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
      const row = focusTicket.current && document.querySelector<HTMLElement>(`button[data-ticket-id="${CSS.escape(focusTicket.current)}"]`);
      const target = row?.getClientRects().length ? row : document.getElementById("customer-tickets-heading");
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [ticket]);
  function leaveList() {
    scrollOrigin.current = window.scrollY;
    setReplyTo(undefined);
  }
  function openTicket(id: Id<"tickets">) {
    leaveList();
    navigation.openTicket(id);
  }
  function openAsk(ticketId: Id<"tickets">, askId: string) {
    leaveList();
    navigation.openAsk(ticketId, askId);
  }
  function openReply(id: Id<"tickets">) {
    openTicket(id);
    setReplyTo(id);
  }
  const signOut = async () => {
    const { unsentReplies } = await import("./saved-replies");
    if (unsentReplies(viewer.customerId).size && !await ask({ title: words.unsentTitle, description: words.unsentHint, confirmLabel: t("signOut") })) return;
    await composer.signOut();
  };
  const foreignDraft = composer.foreignDraft;
  const composerLabel = foreignDraft
    ? (language === "th" ? "ทำฉบับร่างต่อ" : "Continue draft")
    : t(composer.hasDraft ? "resumeTicket" : "newTicket");
  const draftStrip = composer.hasDraft && !composer.open && !ticket;
  function discardDraft() {
    composer.discard();
    requestAnimationFrame(() => document.getElementById("customer-new-ticket")?.focus());
  }

  // A form can close and open again while it sends, and the Project can change meanwhile, so the end asks where the customer is now.
  // The form tells its own Project, which the draft no longer has by then.
  const submitted = useRef<(id?: Id<"tickets">, createdProject?: typeof composer.project) => void>(() => {});
  submitted.current = (id, createdProject) => {
    composer.complete();
    if (id) navigation.openTicket(id, undefined, createdProject && createdProject._id !== project?._id ? { key: createdProject.key } : undefined);
  };

  return <main className="min-h-screen px-3 sm:px-5">
    <Suspense><FileDrop /></Suspense>
    <a href={ticket ? "#customer-ticket-detail" : "#customer-results-heading"} onClick={event => {
      const heading = document.querySelector<HTMLElement>(event.currentTarget.hash) ?? document.getElementById("customer-tickets-heading");
      if (!heading) return;
      event.preventDefault();
      heading.focus();
    }} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-background focus:p-3 focus:ring-2 focus:ring-ring">{t("skipToTickets")}</a>
    {/* One full-bleed bar with a line under it. On phones it is 44px: Project key, labeled create and account. An open issue has its own bar there. */}
    <header className={cn("sticky top-0 z-30 -mx-3 border-b bg-background sm:-mx-5 sm:px-5 max-sm:[&_button:focus-visible]:ring-inset",
      ticket && "max-lg:hidden")}>
      <div className="mx-auto flex min-h-control min-w-0 max-w-6xl items-center gap-1 px-1 sm:flex-wrap sm:gap-3 sm:px-0 sm:py-1.5">
        <div className="min-w-[4.25rem] flex-1 sm:min-w-0">
          {projects && project ? <ProjectSwitcher compact projects={projects} current={project} onSelect={selectProject} />
            : <p className="truncate px-2 text-sm font-medium">{viewer.displayName}</p>}
        </div>
        {(project || composer.owner) && <Button wrap className="shrink gap-1 px-3 font-semibold max-[359px]:[&_svg]:hidden" type="button" id="customer-new-ticket"
          aria-describedby={draftStrip ? "customer-draft-project" : undefined} aria-expanded={composer.open} onClick={composer.show}>
          {composer.hasDraft ? <PenLine aria-hidden="true" /> : <Plus aria-hidden="true" />}{composerLabel}
        </Button>}
        <DropdownMenu {...toolsMenuRoot}>
          <DropdownMenuTrigger ref={setToolsMenuTrigger} render={<Button type="button" variant="ghost" className="shrink-0 px-2" hint={t("customerQueueMore")} />}
            aria-label={t("customerQueueMore")}>
            <UserRound aria-hidden="true" /><span className="hidden sm:inline">{t("customerQueueMore")}</span><ChevronDown className="hidden text-muted-foreground sm:block" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 max-w-[var(--available-width)]">
            <p className="break-all px-2.5 py-1.5 text-xs text-muted-foreground">{viewer.displayName} · {viewer.email ?? viewer.username}</p>
            <DropdownMenuItem onClick={() => runToolsMenu(() => setAccountOpen(true))}><UserRound aria-hidden="true" />{t("accountTitle")}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <LanguageMenuGroup />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => runToolsMenu(() => { void signOut(); })}><LogOut aria-hidden="true" />{t("signOut")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
    <Dialog open={accountOpen} onOpenChange={setAccountOpen} title={t("accountTitle")} description={t("accountSignedInAs", { username: viewer.username })}>
      <Suspense fallback={<Loading />}>
        <CustomerAccount clerkManaged={viewer.clerkManaged} hasRecoveryCode={!viewer.needsRecoveryCode}>
          {project && <StatusPreference key={project._id} projectId={project._id} />}
        </CustomerAccount>
      </Suspense>
    </Dialog>
    {/* On phones a notice covers the end of the page, so the last action can be scrolled above it. */}
    <div className={cn("mx-auto grid items-start gap-4", ticket ? "max-w-6xl lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]" : "max-w-3xl")}>
      <div className={cn("min-w-0 py-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:pb-24 sm:py-5", ticket && "max-lg:hidden")}>
      <h1 id="customer-tickets-heading" data-dialog-return-focus tabIndex={-1} className="mb-2 scroll-mt-20 text-xl font-semibold tracking-tight text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:[&:not(:focus-visible)]:sr-only">{t("yourTickets")}</h1>
      {draftStrip && composer.owner && composer.project
        ? <DraftStrip id="customer-draft-project" owner={composer.owner} project={composer.project} foreign={foreignDraft} busy={composer.busy}
            onContinue={composer.show} onDiscard={discardDraft} onStartCurrent={composer.startCurrentProject} /> : null}
        <ProjectTicketsBoundary key={project?.key ?? requestedProject ?? "none"}>
          <CustomerHome project={project} email={viewer.email} onNewTicket={composer.hasDraft ? undefined : composer.show}
            onSelect={openTicket} onOpenAsk={openAsk} onReply={openReply}
            reminder={viewer.needsRecoveryCode && !ticket && <RecoveryReminder onOpen={() => setAccountOpen(true)} />}
            ticketOpen={Boolean(ticket)} selectedId={selectedId} query={navigation.query}
            onQuery={navigation.setQuery} onVisibleIds={setVisibleIds} />
        </ProjectTicketsBoundary>
      </div>
        <CustomerTicketDialog ticket={selected} ticketId={ticket} onClose={navigation.closeTicket}
          inResults={selectedId && visible.projectId === projectId ? visible.ids?.includes(selectedId) : undefined}
          section={navigation.section === "reply" ? undefined : navigation.section} onOpenSection={navigation.openSection} onCloseSection={navigation.closeSection}
          answer={selected && projectId && navigation.ask ? { customerId: viewer.customerId, projectId, askId: navigation.ask,
            onBack: navigation.closeAsk, onConversation: () => navigation.openConversation(selected._id), onNext: (ticketId, askId) => navigation.openAsk(ticketId, askId, { replace: true }) } : undefined}
          onOpenPage={navigation.openPage} overlay={selected && navigation.page && !navigation.ask && <Suspense fallback={null}>
            <PageViewer key={navigation.page} ticket={selected} staff={false} pageId={navigation.page as Id<"ticketPages">} step={navigation.step} onNewIssue={composer.show} onOpenAsk={askId => navigation.openAsk(selected._id, askId)} onClose={navigation.closePage} />
          </Suspense>}
          onOpenAsk={askId => { if (selectedId) navigation.openAsk(selectedId, askId); }}
          onOpenNext={(id, askId) => askId ? navigation.openAsk(id, askId, { replace: true }) : navigation.openTicket(id)}
          focusReply={Boolean(selectedId) && replyTo === selectedId} onReplyFocused={() => setReplyTo(undefined)} />
    </div>
    <Dialog open={composer.open} mobileFullScreen dismissible={composer.closable} initialFocus={() => document.querySelector<HTMLElement>("[data-composer-step-heading]") ?? document.getElementById("customer-ticket-title")} onOpenChange={composer.setOpen}
      title={t("newTicket")} description={composer.project ? `${composer.project.name} (${composer.project.key})` : t("customerPortalSubtitle")}>

      {composer.project ? <CustomerTicketWizard key={composer.project._id} draftOwner={composer.owner!}
        active={composer.open} onDiscard={composer.discard} onSubmitted={id => submitted.current(id, composer.project)} /> : null}
    </Dialog>
    {composer.prompt}{prompt}
  </main>;
}

/** Keep draft ownership outside a denied Project subscription. */
class ProjectTicketsBoundary extends Component<{ children: ReactNode }, { denied: boolean }> {
  state = { denied: false };
  static getDerivedStateFromError(error: unknown) {
    if (errorCode(error) !== "PROJECT_NOT_FOUND") throw error;
    return { denied: true };
  }
  render() { return this.state.denied ? <ProjectUnavailable /> : this.props.children; }
}

/** Account upkeep in one quiet line; the hint is for whoever asks why. */
function RecoveryReminder({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return <div role="status">
    <Button type="button" variant="ghost" className="justify-start px-1" onClick={onOpen} aria-describedby="customer-recovery-hint">
      <KeyRound aria-hidden className="text-tone-amber" />{t("recoveryCodeCreate")}
      <span id="customer-recovery-hint" className="min-w-0 truncate font-normal text-muted-foreground max-sm:sr-only">{t("recoveryCodeNeeded")}</span>
      <ChevronRight aria-hidden className="text-muted-foreground" />
    </Button>
  </div>;
}

function ProjectUnavailable() {
  const { t } = useI18n();
  return <Notice>{t("projectMissing")}</Notice>;
}
