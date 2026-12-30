import { errorCode } from "../../../shared/errors";
import { LanguageMenuGroup } from "@/components/language-menu";
import { ProjectSwitcher, useCurrentProject } from "@/components/project-controls";
import { Button, IconButton } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { CustomerNewIssue, preloadNewIssue, useFormBeside } from "./customer-new-issue";
import { DraftStrip } from "./ticket-composer-lazy";
import { useI18n } from "@/lib/i18n";
import { addPlace, handOver, type DroppedFiles } from "@/lib/file-drop";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/use-media-query";
import { followKeyboard } from "@/lib/visible-area";
import type { Id } from "@convex/_generated/dataModel";
import { BookOpen, ChevronRight, KeyRound, LogOut, PenLine, Plus, UserRound } from "lucide-react";
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspaceTicket } from "./adapter";
import { useQuestionCopy } from "@/features/questions/question-copy";
import { StatusPreference } from "@/features/questions/status-preference";
import { CustomerHome } from "./customer-home";
import { showSavedWidth } from "./list-width";
import { CustomerTicketDialog, preloadCustomerTicket } from "./customer-ticket-dialog";
import { useComposer } from "./use-composer";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, useMenuAction,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceNavigation } from "./use-workspace-navigation";
import { MEDIA_POLICY } from "../../../shared/ticket-contracts";

const CustomerAccount = lazy(() => import("@/components/account-dialogs").then(module => ({ default: module.CustomerAccount })));

const ListWidthLine = lazy(() => import("./list-width-line").then(module => ({ default: module.ListWidthLine })));
const FileDropGate = lazy(() => import("@/components/file-drop-gate").then(module => ({ default: module.FileDropGate })));
const loadFileDrop = () => import("./file-drop").then(module => module.FileDrop);
const GuidesDialog = lazy(() => import("@/features/guides/guides-dialog").then(module => ({ default: module.GuidesDialog })));
const PageViewer = lazy(() => import("@/features/pages/page-viewer").then(module => ({ default: module.PageViewer })));

export function CustomerPortal({ viewer, onLogout }: {
  viewer: { customerId: string; username: string; displayName: string; email?: string | null; clerkManaged?: boolean; needsRecoveryCode: boolean }; onLogout: () => Promise<void>;
}) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [guides, setGuides] = useState(false);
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
    if (!listed) return;
    // Someone who already opened New issue waits for it, so that comes first.
    if (composer.open) void preloadNewIssue(true).then(preloadCustomerTicket);
    else void preloadCustomerTicket().then(() => preloadNewIssue(false));
  }, [listed, composer.open]);
  const frame = useRef<HTMLElement>(null);
  useLayoutEffect(() => showSavedWidth(frame.current!), []);
  useEffect(() => followKeyboard(frame.current!), []);
  // After a reload the open issue may stand far down the list.
  const shownRow = useRef(!ticket);
  useEffect(() => {
    if (!listed || shownRow.current) return;
    shownRow.current = true;
    document.querySelector("#customer-list [aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [listed]);
  const previousSelection = useRef(ticket);
  const focusTicket = useRef<Id<"tickets"> | null>(null);
  if (selectedId) focusTicket.current = selectedId;
  /** The rows that were on the screen and where, the opened one last: it may move to another group. */
  const place = useRef<{ id?: string; top: number }[]>([]);
  useEffect(() => {
    const previous = previousSelection.current;
    previousSelection.current = ticket;
    if (!previous || ticket) return;
    const frame = requestAnimationFrame(() => {
      // Rows may have come in above meanwhile, so one that was there goes back to its place.
      for (const { id, top } of place.current.splice(0)) {
        const row = document.querySelector(`[data-ticket-row="${id}"]`);
        if (!row?.getClientRects().length) continue;
        window.scrollBy({ top: row.getBoundingClientRect().top - top, behavior: "instant" });
        break;
      }
      // Filtering can close detail while focus remains in the search or filter controls.
      // Browser Back removes the focused panel; recover that lost focus only.
      if (document.activeElement && document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
      const row = focusTicket.current && document.querySelector<HTMLElement>(`button[data-ticket-id="${CSS.escape(focusTicket.current)}"]`);
      const target = row?.getClientRects().length ? row : document.getElementById("customer-tickets-heading");
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [ticket]);
  function leaveList(opened: Id<"tickets">) {
    const seen = [...document.querySelectorAll<HTMLElement>("[data-ticket-row]")]
      .map(row => ({ id: row.dataset.ticketRow, ...row.getBoundingClientRect().toJSON() as DOMRect }))
      .filter(row => row.bottom > 0 && row.top < innerHeight);
    // From one issue to the next the list is hidden, and its place stays.
    if (seen.length) place.current = seen.sort((a, b) => Number(a.id === opened) - Number(b.id === opened));
    setReplyTo(undefined);
  }
  // A page of an issue covers both, so there the form is a window of its own.
  const beside = useFormBeside() && !navigation.page, formBeside = beside && composer.open;
  // A phone shows no line between list and chat and has no keyboard for the rows, so it never fetches them.
  const lineUsed = useMediaQuery("(min-width: 1024px), (any-pointer: fine)");
  /** The list stays usable beside the form. What it opens takes the place of the form, which keeps its words. */
  const instead = async (go: () => void) => {
    if (formBeside) await composer.leave();
    if (await navigation.leaveLayer()) go();
  };
  function openTicket(id: Id<"tickets">) {
    leaveList(id);
    void instead(() => navigation.openTicket(id));
  }
  function openAsk(ticketId: Id<"tickets">, askId: string) {
    leaveList(ticketId);
    void instead(() => navigation.openAsk(ticketId, askId, { replace: Boolean(ticket) }));
  }
  function openReply(id: Id<"tickets">) {
    openTicket(id);
    setReplyTo(id);
  }
  /** The files go into its reply box. Nothing is sent. */
  function openWithFiles(id: Id<"tickets">, dropped: DroppedFiles) {
    // Its reply box may lie behind the form, the details or a question.
    if (id !== ticket || formBeside || navigation.section || navigation.ask) openTicket(id);
    handOver(id, dropped);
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
  // Files dropped on the top of the list begin a new issue, or go to the one that is not finished.
  const top = useRef<HTMLElement>(null);
  const { show, owner: draftOwner, takesFiles } = composer;
  const newest = useRef({ show, draftOwner });
  useEffect(() => { newest.current = { show, draftOwner }; });
  const dropLabel = t("dropForNew");
  useEffect(() => {
    if (takesFiles) return addPlace(top.current!, { look: "bar", label: dropLabel, take: dropped => { newest.current.show(); handOver("new", dropped); }, room: () => {
      const items = newest.current.draftOwner?.getSnapshot().items ?? [], videos = items.filter(item => item.isVideo).length;
      return { photos: MEDIA_POLICY.image.maxCount - items.length + videos, videos: MEDIA_POLICY.video.maxCount - videos };
    } });
  }, [takesFiles, dropLabel]);
  const draftStrip = composer.hasDraft && !composer.open && !ticket;
  function discardDraft() {
    composer.discard();
    requestAnimationFrame(() => document.getElementById("customer-new-ticket")?.focus());
  }

  // A form can close and open again while it sends, and the Project can change meanwhile, so the end asks where the customer is now.
  // The form tells its own Project, which the draft no longer has by then.
  const submitted = useRef<(id?: Id<"tickets">, createdProject?: typeof composer.project) => void>(() => {});
  /** Said to a screen reader. The issue that opens shows it. */
  const [sent, setSent] = useState<Id<"tickets">>();
  submitted.current = (id, createdProject) => {
    composer.complete();
    setSent(id);
    if (id) navigation.openTicket(id, undefined, createdProject && createdProject._id !== project?._id ? { key: createdProject.key } : undefined);
  };

  const newIssue = <CustomerNewIssue composer={composer} beside={beside} severalProjects={(projects?.length ?? 0) > 1 || Boolean(foreignDraft)} onSubmitted={(id, createdProject) => submitted.current(id, createdProject)} />;

  // On a computer list and chat stand side by side and each scrolls on its own; the page never does.
  // Below that the list is the page, so the browser's address bar can fold away, and an open issue covers it.
  return <main ref={frame} data-frame={ticket ? "issue" : "list"} className={cn("max-lg:min-h-screen lg:fixed lg:inset-x-0 lg:top-[var(--visible-top,0px)] lg:grid lg:h-[var(--visible-height,100dvh)] lg:overflow-hidden",
    "lg:grid-cols-[clamp(280px,var(--list,clamp(300px,37vw,480px)),50vw)_1px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]")}>
    <Suspense><FileDropGate load={loadFileDrop} /></Suspense>
    <a href={ticket ? "#customer-ticket-detail" : "#customer-results-heading"} onClick={event => {
      const heading = document.querySelector<HTMLElement>(event.currentTarget.hash) ?? document.getElementById("customer-tickets-heading");
      if (!heading) return;
      event.preventDefault();
      heading.focus();
    }} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-background focus:p-3 focus:ring-2 focus:ring-ring">{t("skipToTickets")}</a>
    <div id="customer-list" className={cn("min-w-0 lg:overflow-y-auto lg:overscroll-contain", ticket && "max-lg:hidden")}>
      {/* An open issue has its own bar on a phone. */}
      <header ref={top} className="sticky top-0 z-30 flex min-h-[max(3rem,calc(var(--control)+.5rem))] items-center border-b bg-background [&_button:focus-visible]:ring-inset">
        <div className="mx-auto flex w-full min-w-0 max-w-3xl items-center gap-1 px-1 sm:px-3 lg:px-1">
          <div className="min-w-[4.25rem] flex-1">
            {projects && project ? <ProjectSwitcher compact projects={projects} current={project} onSelect={selectProject} />
              : <p className="truncate px-2 text-sm font-medium">{viewer.displayName}</p>}
          </div>
          {(project || composer.owner) && <Button wrap className="shrink gap-1 px-3 font-semibold max-[359px]:[&_svg]:hidden" type="button" id="customer-new-ticket"
            aria-describedby={draftStrip ? "customer-draft-project" : undefined} aria-haspopup="dialog" aria-expanded={composer.open} onClick={() => formBeside ? document.getElementById("customer-ticket-description")?.focus() : composer.show()}>
            {composer.hasDraft ? <PenLine aria-hidden="true" /> : <Plus aria-hidden="true" />}{composerLabel}
          </Button>}
          <DropdownMenu {...toolsMenuRoot}>
            <DropdownMenuTrigger ref={setToolsMenuTrigger} render={<IconButton label={t("customerQueueMore")} className="shrink-0" />}>
              <UserRound aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 max-w-[var(--available-width)]">
              <p className="break-all px-2.5 py-1.5 text-xs text-muted-foreground">{viewer.displayName} · {viewer.email ?? viewer.username}</p>
              <DropdownMenuItem onClick={() => runToolsMenu(() => setAccountOpen(true))}><UserRound aria-hidden="true" />{t("accountTitle")}</DropdownMenuItem>
              {project && <DropdownMenuItem onClick={() => runToolsMenu(() => setGuides(true))}><BookOpen aria-hidden="true" />{language === "th" ? "คู่มือ" : "Guides"}</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <LanguageMenuGroup />
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => runToolsMenu(() => { void signOut(); })}><LogOut aria-hidden="true" />{t("signOut")}</DropdownMenuItem>
              <Keys />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {/* On phones a notice covers the end of the page, so the last action can be scrolled above it. */}
      <div className="mx-auto max-w-3xl px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 max-sm:pb-24">
        <h1 id="customer-tickets-heading" data-dialog-return-focus tabIndex={-1} className="mb-2 scroll-mt-20 text-xl font-semibold tracking-tight text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&:not(:focus-visible)]:sr-only">{t("yourTickets")}</h1>
        {draftStrip && composer.owner && composer.project
          ? <DraftStrip id="customer-draft-project" owner={composer.owner} project={composer.project} foreign={foreignDraft} busy={composer.busy}
              onContinue={composer.show} onDiscard={discardDraft} onStartCurrent={composer.startCurrentProject} /> : null}
        <ProjectTicketsBoundary key={project?.key ?? requestedProject ?? "none"}>
          <CustomerHome project={project} email={viewer.email} onNewTicket={composer.hasDraft ? undefined : composer.show}
            onSelect={openTicket} onOpenAsk={openAsk} onReply={openReply} onFiles={openWithFiles}
            reminder={viewer.needsRecoveryCode && !ticket && <RecoveryReminder onOpen={() => setAccountOpen(true)} />}
            selectedId={selectedId ?? ticket as Id<"tickets"> | null} query={navigation.query}
            onQuery={navigation.setQuery} onVisibleIds={setVisibleIds} />
        </ProjectTicketsBoundary>
      </div>
    </div>
    {lineUsed && <Suspense fallback={<div className="bg-border max-lg:hidden" />}><ListWidthLine controls="customer-list" /></Suspense>}
    <div className={cn("relative min-w-0", !ticket && "max-lg:hidden")}>
      <div inert={formBeside} className="lg:h-full">
      {!ticket && <p className="grid h-full place-content-center p-6 text-center text-sm text-muted-foreground print:hidden">{t("chooseIssue")}</p>}
      <CustomerTicketDialog ticket={selected} ticketId={ticket} onClose={navigation.closeTicket}
        inResults={selectedId && visible.projectId === projectId ? visible.ids?.includes(selectedId) : undefined}
        section={navigation.section === "reply" ? undefined : navigation.section} onOpenSection={navigation.openSection} onCloseSection={navigation.closeSection}
        answer={selected && projectId && navigation.ask ? { customerId: viewer.customerId, projectId, askId: navigation.ask,
          onBack: navigation.closeAsk, onConversation: () => navigation.openConversation(selected._id), onNext: (ticketId, askId) => navigation.openAsk(ticketId, askId, { replace: true }) } : undefined}
        onOpenPage={navigation.openPage} overlay={selected && navigation.page && !navigation.ask && <Suspense fallback={null}>
          <PageViewer key={navigation.page} ticket={selected} staff={false} pageId={navigation.page as Id<"ticketPages">} step={navigation.step} onNewIssue={composer.show} onOpenAsk={askId => navigation.openAsk(selected._id, askId)} onClose={navigation.closePage} />
        </Suspense>}
        onOpenAsk={askId => { if (selectedId) navigation.openAsk(selectedId, askId); }}
        onOpenNext={(id, askId) => void instead(() => askId ? navigation.openAsk(id, askId, { replace: true }) : navigation.openTicket(id))}
        behind={composer.open || Boolean(navigation.page)} focusReply={Boolean(selectedId) && replyTo === selectedId} onReplyFocused={() => setReplyTo(undefined)} />
      </div>
      {beside && newIssue}
    </div>
    <Dialog open={accountOpen} onOpenChange={setAccountOpen} title={t("accountTitle")} description={t("accountSignedInAs", { username: viewer.username })}>
      <Suspense fallback={<Loading />}>
        <CustomerAccount clerkManaged={viewer.clerkManaged} hasRecoveryCode={!viewer.needsRecoveryCode}>
          {project && <StatusPreference key={project._id} projectId={project._id} />}
        </CustomerAccount>
      </Suspense>
    </Dialog>
    {!beside && newIssue}
    {guides && project && <Suspense><GuidesDialog projectId={project._id} close={() => setGuides(false)} /></Suspense>}
    {composer.prompt}{prompt}
    <p role="status" className="sr-only">{sent && <span key={sent}>{t("ticketSubmitted")}</span>}</p>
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

/** What a keyboard can do, where there is one. */
function Keys() {
  const { t } = useI18n();
  const alt = /Mac|iP(hone|ad)/.test(navigator.platform) ? "\u2325" : "Alt";
  return <div className="max-lg:hidden finger:hidden">
    <DropdownMenuSeparator />
    <dl className="space-y-1 px-2.5 py-1.5 text-xs text-muted-foreground">
      {([[`${alt} \u2191 \u2193`, "keyNextIssue"], ["/", "keyFind"], ["Shift \u21b5", "keyNewLine"]] as const).map(([keys, name]) =>
        <div key={name} className="flex justify-between gap-3"><dt>{t(name)}</dt><dd><kbd className="font-mono text-foreground">{keys}</kbd></dd></div>)}
    </dl>
  </div>;
}

/** Account upkeep in one quiet line; the hint is for whoever asks why. */
function RecoveryReminder({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return <div role="status">
    <Button type="button" variant="ghost" wrap className="justify-start px-1" onClick={onOpen} aria-describedby="customer-recovery-hint">
      <KeyRound aria-hidden className="text-tone-amber" />{t("recoveryCodeCreate")}
      <span id="customer-recovery-hint" className="min-w-0 font-normal text-muted-foreground max-sm:sr-only">{t("recoveryCodeNeeded")}</span>
      <ChevronRight aria-hidden className="text-muted-foreground" />
    </Button>
  </div>;
}

function ProjectUnavailable() {
  const { t } = useI18n();
  return <Notice>{t("projectMissing")}</Notice>;
}
