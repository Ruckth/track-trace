import { errorCode } from "../../../shared/errors";
import { DiscardTicketDraft } from "./discard-ticket-draft";
import type { DisposableTicketDraft } from "./draft";
import { queueNeighbors } from "@/lib/staff-ticket-queue";
import { LanguageMenuGroup } from "@/components/language-menu";
import { ProjectSwitcher, useCurrentProject } from "@/components/project-controls";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Surface } from "@/components/ui/surface";
import { CustomerTicketWizard } from "./customer-ticket-wizard";
import { useI18n } from "@/lib/i18n";
import { type ProjectSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Id } from "@convex/_generated/dataModel";
import { ChevronDown, ChevronRight, KeyRound, LogOut, PenLine, Plus, UserRound } from "lucide-react";
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useWorkspaceTicket } from "./adapter";
import { useMarkRead } from "@/features/questions/adapters/customer-asks";
import { StatusPreference } from "@/features/questions/status-preference";
import { CustomerHome } from "./customer-home";
import { CustomerTicketDialog } from "./customer-ticket-dialog";
import { useComposer } from "./use-composer";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useMenuAction,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceNavigation } from "./use-workspace-navigation";

const CustomerAccount = lazy(() => import("@/components/account-dialogs").then(module => ({ default: module.CustomerAccount })));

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
  const { root: toolsMenuRoot, setTrigger: setToolsMenuTrigger, run: runToolsMenu } = useMenuAction();
  const projectId = project?._id;
  const matchesProject = Boolean(project && (!navigation.project || navigation.project === project.key));
  const workspaceTicket = useWorkspaceTicket(matchesProject ? ticket : null, projectId);
  const selected = projects === undefined || matchesProject ? workspaceTicket : null;
  const selectedId = selected?._id ?? null;
  // Answering a question shows none of the replies, so those stay unread.
  useMarkRead(projectId, navigation.ask ? null : selectedId);
  const [replyTo, setReplyTo] = useState<Id<"tickets">>();
  const [visible, setVisible] = useState<{ projectId?: Id<"projects">; ids?: Id<"tickets">[] }>({});
  const visibleIds = visible.projectId === projectId ? visible.ids ?? [] : [];
  const setVisibleIds = useCallback((ids: Id<"tickets">[] | undefined) => setVisible({ projectId, ids }), [projectId]);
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
  const sequence = useRef<Id<"tickets">[]>([]);
  const previousProject = useRef(project?._id);
  if (previousProject.current !== project?._id) {
    previousProject.current = project?._id;
    sequence.current = [];
  }
  function leaveList() {
    sequence.current = visibleIds;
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
  const answering = Boolean(ticket && navigation.ask);
  if (selectedId && sequence.current.length === 0 && visibleIds.includes(selectedId)) sequence.current = visibleIds;
  const { previous: previousId, next: nextId } = queueNeighbors(selectedId, visibleIds, sequence.current);
  const foreignDraft = composer.foreignDraft;
  const composerLabel = foreignDraft
    ? (language === "th" ? "ทำฉบับร่างต่อ" : "Continue draft")
    : t(composer.hasDraft ? "resumeTicket" : "newTicket");
  const draftStrip = composer.hasDraft && !composer.open && !ticket;
  function discardDraft() {
    composer.discard();
    requestAnimationFrame(() => document.getElementById("customer-new-ticket")?.focus());
  }

  return <main className="aurora-canvas min-h-screen px-3 sm:px-5 sm:pt-3">
    <a href={ticket ? "#customer-ticket-detail" : "#customer-results-heading"} onClick={event => {
      const heading = document.querySelector<HTMLElement>(event.currentTarget.hash) ?? document.getElementById("customer-tickets-heading");
      if (!heading) return;
      event.preventDefault();
      heading.focus();
    }} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-background focus:p-3 focus:ring-2 focus:ring-ring">{t("skipToTickets")}</a>
    {/* Solid surface, not glass. Phones get one flat, full-bleed 44px bar: Project key, labeled create and account. */}
    <header className={cn("sticky top-0 z-30 mx-auto max-w-6xl rounded-2xl border border-border bg-card shadow-sm max-sm:-mx-3 max-sm:rounded-none max-sm:border-x-0 max-sm:border-t-0 max-sm:shadow-none max-sm:[&_button:focus-visible]:ring-inset",
      answering && "max-lg:hidden")}>
      <div className="flex min-h-control min-w-0 items-center gap-1 px-1 sm:flex-wrap sm:gap-3 sm:px-4 sm:py-1">
        <div className="min-w-[4.25rem] flex-1 sm:min-w-0">
          {projects && project ? <ProjectSwitcher compact projects={projects} current={project} onSelect={selectProject} />
            : <p className="truncate px-2 text-sm font-medium">{viewer.displayName}</p>}
        </div>
        {(project || composer.owner) && <Button className="max-w-full shrink gap-1 whitespace-normal px-2.5 text-sm leading-tight font-semibold max-[359px]:[&_svg]:hidden sm:px-4" type="button" id="customer-new-ticket"
          aria-describedby={draftStrip ? "customer-draft-project" : undefined} aria-expanded={composer.open} onClick={composer.show}>
          {composer.hasDraft ? <PenLine aria-hidden="true" /> : <Plus aria-hidden="true" />}{composerLabel}
        </Button>}
        <DropdownMenu {...toolsMenuRoot}>
          <DropdownMenuTrigger ref={setToolsMenuTrigger} render={<Button type="button" variant="outline" className="shrink-0 px-2" hint={t("customerQueueMore")} />}
            aria-label={t("customerQueueMore")}>
            <UserRound aria-hidden="true" /><span className="hidden sm:inline">{t("customerQueueMore")}</span><ChevronDown className="hidden text-muted-foreground sm:block" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 max-w-[var(--available-width)]">
            <p className="break-all px-2.5 py-1.5 text-xs text-muted-foreground">{viewer.displayName} · {viewer.email ?? viewer.username}</p>
            <DropdownMenuItem onClick={() => runToolsMenu(() => setAccountOpen(true))}><UserRound aria-hidden="true" />{t("accountTitle")}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <LanguageMenuGroup />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => runToolsMenu(() => { void composer.signOut(); })}><LogOut aria-hidden="true" />{t("signOut")}</DropdownMenuItem>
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
    <div className={cn("mx-auto py-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:py-5", ticket ? "max-w-6xl" : "max-w-3xl")}>
      <h1 id="customer-tickets-heading" data-dialog-return-focus tabIndex={-1} className={cn("mb-2 scroll-mt-20 text-xl font-semibold sm:mb-3 tracking-tight text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-3xl", ticket && "hidden lg:block")}>{t("yourTickets")}</h1>
      {draftStrip && composer.owner && composer.project
        ? <DraftStrip owner={composer.owner} project={composer.project} foreign={foreignDraft} busy={composer.busy}
            onDiscard={discardDraft} onStartCurrent={composer.startCurrentProject} /> : null}
      <div className={cn("grid items-start gap-4", ticket && "lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]")}>
        <ProjectTicketsBoundary key={project?.key ?? requestedProject ?? "none"}>
          <CustomerHome project={project} email={viewer.email} composerLabel={composerLabel} onNewTicket={composer.show}
            onSelect={openTicket} onOpenAsk={openAsk} onReply={openReply}
            reminder={viewer.needsRecoveryCode && !ticket && <RecoveryReminder onOpen={() => setAccountOpen(true)} />}
            ticketOpen={Boolean(ticket)} selectedId={selectedId} query={navigation.query}
            onQuery={navigation.setQuery} onVisibleIds={setVisibleIds} />
        </ProjectTicketsBoundary>
        <CustomerTicketDialog ticket={selected} ticketId={ticket} onClose={navigation.closeTicket}
          inResults={selectedId && visible.projectId === projectId ? visible.ids?.includes(selectedId) : undefined}
          inline initialSection={navigation.section}
          answer={selected && projectId && navigation.ask ? { customerId: viewer.customerId, projectId, askId: navigation.ask,
            onBack: navigation.closeAsk, onNext: (ticketId, askId) => navigation.openAsk(ticketId, askId, { replace: true }) } : undefined}
          onOpenAsk={askId => { if (selectedId) navigation.openAsk(selectedId, askId); }}
          focusReply={Boolean(selectedId) && replyTo === selectedId} onReplyFocused={() => setReplyTo(undefined)}
          onPrevious={previousId ? () => navigation.changeTicket(previousId) : undefined}
          onNext={nextId ? () => navigation.changeTicket(nextId) : undefined} />
      </div>
      {viewer.needsRecoveryCode && ticket && !answering && <RecoveryReminder className="mt-4" onOpen={() => setAccountOpen(true)} />}
    </div>
    <Dialog open={composer.open} mobileFullScreen dismissible={!composer.busy} initialFocus={() => document.querySelector<HTMLElement>("[data-composer-step-heading]") ?? document.getElementById("customer-ticket-title")} onOpenChange={composer.setOpen}
      title={t("newTicket")} description={composer.project ? `${composer.project.name} (${composer.project.key})` : t("customerPortalSubtitle")}>

      {composer.project ? <CustomerTicketWizard key={composer.project._id} draftOwner={composer.owner!}
        active={composer.open} onSubmitted={id => {
          const createdProject = composer.project;
          composer.complete();
          if (id) {
            sequence.current = createdProject?._id === projectId ? [id, ...visibleIds.filter(item => item !== id)] : [];
            navigation.openTicket(id, undefined, createdProject && createdProject._id !== project?._id ? { key: createdProject.key } : undefined);
          }
        }} /> : null}
      {composer.hasDraft && composer.owner && <div className="mt-3"><DiscardTicketDraft busy={composer.busy} owner={composer.owner} onDiscard={composer.discard} /></div>}
    </Dialog>
    {composer.prompt}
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

function RecoveryReminder({ onOpen, className }: { onOpen: () => void; className?: string }) {
  const { t } = useI18n();
  return <Surface role="status" className={cn("py-0 sm:pb-2", className)}>
    <button type="button" onClick={onOpen} aria-describedby="customer-recovery-hint"
      className="flex min-h-control w-full items-center gap-3 rounded-xl text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <KeyRound aria-hidden className="size-5 shrink-0 text-tone-amber" />
      <span className="min-w-0 flex-1 text-sm font-semibold">{t("recoveryCodeCreate")}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0" />
    </button>
    <p id="customer-recovery-hint" className="pl-8 text-xs leading-5 text-muted-foreground max-sm:sr-only">{t("recoveryCodeNeeded")}</p>
  </Surface>;
}

/** Names the unsent draft beside the list; the header button continues it. */
function DraftStrip({ owner, project, foreign, busy, onDiscard, onStartCurrent }: {
  owner: DisposableTicketDraft; project: ProjectSummary; foreign: boolean; busy: boolean; onDiscard: () => void; onStartCurrent: () => void;
}) {
  const { t } = useI18n();
  const title = useSyncExternalStore(owner.subscribe, () => owner.getSnapshot().title).trim();
  return <Surface role="status" className="mb-4 flex flex-wrap items-start gap-x-3 gap-y-1 text-sm sm:items-center py-2">
    <PenLine aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary sm:mt-0" />
    <p id="customer-draft-project" className="min-w-0 flex-1 basis-56">
      <span className="font-semibold text-foreground">{t("customerQueueDraftLabel")}: </span>
      <span className="break-words text-foreground [overflow-wrap:anywhere]">{title || t("composerUntitled")}</span>
      <span className="block text-xs text-muted-foreground">
        {foreign ? t("customerQueueDraftProject", { project: project.name }) : `${project.name} (${project.key}) · ${t("customerQueueDraftHint")}`}
      </span>
      <span className="block text-xs text-muted-foreground">{t("draftSessionHint")}</span>
    </p>
    <div className="-my-1 ml-auto flex flex-wrap">
      {foreign && <DiscardTicketDraft busy={busy} owner={owner} startCurrent onDiscard={onStartCurrent} />}
      <DiscardTicketDraft busy={busy} owner={owner} onDiscard={onDiscard} />
    </div>
  </Surface>;
}

function ProjectUnavailable() {
  const { t } = useI18n();
  return <Notice>{t("projectMissing")}</Notice>;
}
