import { FormEvent, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useProjects, useCreateProject, useProjectMembers } from "@/app/adapter";
import { toast } from "sonner";
import { dismissNotices } from "@/features/tickets/operation-notices";
import { ChevronDown, FolderKanban, Plus, Trash2, UsersRound } from "lucide-react";
import type { Id } from "../../convex/_generated/dataModel";
import { projectKeyExample, suggestProjectKey } from "../../shared/ticket-numbers";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { useConfirm } from "@/components/ui/confirm";
import { dayLabel } from "@/lib/activity-time";
import { useStaffCopy } from "@/lib/staff-copy";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger, useMenuAction,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Surface } from "@/components/ui/surface";
import { localizeError, useI18n } from "@/lib/i18n";
import { pickProject } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/use-media-query";
import type { ListView } from "@/app/workspace-search";

import type { ProjectSummary } from "@/lib/types";

/**
 * The Projects this account can use and the one currently open. The open
 * Project lives in the URL, so a refresh or a shared link keeps it.
 */
export function useCurrentProject(
  requestedKey: string | undefined,
  navigateProject: (key: string, replace: boolean, view?: ListView) => void,
) {
  const projects = useProjects();
  const { t } = useI18n();
  const lastNotice = useRef<string | null>(null);
  const current = projects ? pickProject(projects, requestedKey ?? null) : undefined;
  // An Undo closure belongs to the Project and session that produced it.
  useEffect(() => () => dismissNotices(toast), [current?.key]);

  useEffect(() => {
    if (!projects) return;
    const requested = requestedKey?.trim().toUpperCase();
    if (requested && requested !== current?.key) {
      if (lastNotice.current !== requested) {
        lastNotice.current = requested;
        toast.info(current ? t("fallbackProject", { project: current.name }) : t("fallbackProjectEmpty"));
      }
    } else {
      lastNotice.current = null;
    }
    if (current && requestedKey !== current.key) navigateProject(current.key, true);
  }, [current, projects, requestedKey, navigateProject, t]);

  const select = useCallback((key: string, view?: ListView) => {
    if (key !== current?.key) navigateProject(key, false, view);
  }, [current, navigateProject]);

  return { projects, current, select };
}

const projectLabel = (project: ProjectSummary) => `${project.name} (${project.key})`;

/**
 * The open Project. With several Projects it is a single-choice menu; with one
 * it is a plain label. Create Project, when offered, is a separate action.
 */
export function ProjectSwitcher({
  projects,
  current,
  onSelect,
  onCreate,
  compact = false,
  tools,
}: {
  projects: ProjectSummary[];
  current: ProjectSummary;
  onSelect: (key: string) => void;
  onCreate?: () => void;
  compact?: boolean;
  /** Project-scoped actions grouped under this menu; `run` defers each action until the menu closes and returns focus. */
  tools?: (run: (action: () => void) => void) => ReactNode;
}) {
  const { t } = useI18n();
  const s = useStaffCopy();
  const { root: menuRoot, setTrigger, run: runMenu } = useMenuAction();
  const wideHeader = useMediaQuery("(min-width: 480px)");
  const visibleName = compact && !wideHeader ? current.key : projectLabel(current);
  const visibleLabel = <span className="truncate">{visibleName}</span>;
  const single = projects.length === 1;
  if (single && !tools) {
    return (
      <span className={cn("inline-flex min-h-control min-w-0 max-w-full items-center gap-2 rounded-lg bg-field px-3 text-sm font-medium", compact && "max-[479px]:px-2")} title={projectLabel(current)}>
        <FolderKanban className={cn("size-4 shrink-0 text-muted-foreground", compact && "max-[479px]:hidden")} aria-hidden="true" />
        {visibleLabel}
      </span>
    );
  }
  return (
    <DropdownMenu {...menuRoot}>
      <DropdownMenuTrigger ref={setTrigger} render={<Button type="button" variant="outline" className={cn("min-w-0 max-w-full justify-start gap-2 px-3 text-left", compact && "max-[479px]:gap-1 max-[479px]:px-2")} hint={projectLabel(current)} />}
        aria-label={`${single ? s.manageProject : t("chooseProject")}: ${visibleName}`}>
        <FolderKanban className={cn("text-muted-foreground", compact && "max-[479px]:hidden")} aria-hidden="true" />
        {visibleLabel}
        <ChevronDown className="ml-auto text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56 min-w-0 max-w-[var(--available-width)]">
        {single ? null : <DropdownMenuRadioGroup value={current.key} onValueChange={value => onSelect(String(value))}>
          {projects.map(project => (
            <DropdownMenuRadioItem key={project._id} value={project.key} closeOnClick className="whitespace-normal break-words">
              {projectLabel(project)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>}
        {tools ? <>
          {single ? null : <DropdownMenuSeparator />}
          {tools(runMenu)}
        </> : null}
        {onCreate ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => runMenu(onCreate)}><Plus aria-hidden="true" />{t("newProject")}…</DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NoProjects({ action, account, headingId }: { action?: ReactNode; account?: ReactNode; headingId?: string }) {
  const { t } = useI18n();
  return (
    <EmptyState page icon={FolderKanban} heading={2} headingId={headingId} title={t("noProjectsTitle")}
      hint={action ? t("noProjectsStaff") : t("noProjectsCustomer")} action={action ?? account} />
  );
}

export function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (key: string) => void;
}) {
  const { t } = useI18n();
  const s = useStaffCopy();
  const createProject = useCreateProject();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const example = projectKeyExample(key);

  useEffect(() => {
    if (open) return;
    setName("");
    setKey("");
    setKeyEdited(false);
    setKeyError("");
  }, [open]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    let createdKey: string | null = null;
    try {
      const project = await createProject({ name, key });
      toast.success(t("projectCreated", { key: project.key }));
      createdKey = project.key;
    } catch (error) {
      // Key errors, including a duplicate key, stay beside the field being corrected.
      setKeyError(localizeError(error, t));
    }
    setBusy(false);
    if (createdKey !== null) {
      onCreated(createdKey);
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)} title={t("newProject")} description={t("newProjectDescription")}>
      <form className="space-y-4" onSubmit={(event) => void onSubmit(event)}>
        <Field label={t("projectName")}>
          <Input
            value={name}
            maxLength={80}
            autoFocus
            onChange={(event) => {
              setName(event.target.value);
              setKeyError("");
              if (!keyEdited) setKey(suggestProjectKey(event.target.value));
            }}
          />
        </Field>
        <Field label={t("projectKey")} hint={s.keyRule} error={keyError && <span role="alert">{keyError}</span>}>
          <Input className="font-mono uppercase"
            value={key}
            maxLength={10}
            aria-describedby="project-key-preview"
            onChange={(event) => {
              setKey(event.target.value.toUpperCase());
              setKeyEdited(true);
              setKeyError("");
            }}
          />
          <span id="project-key-preview" aria-live="polite" className="block text-sm font-medium">
            {example ? s.keyPreview(example) : s.keyInvalid}
          </span>
        </Field>
        <DialogFooter busy={busy} onCancel={() => onOpenChange(false)}>
          <Button busy={busy} type="submit" disabled={!name.trim() || !example}>
            <Plus />
            {busy ? t("creatingProject") : t("createProject")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function ProjectMembersDialog({
  project,
  owner,
  open,
  onOpenChange,
}: {
  project: ProjectSummary;
  owner: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, language } = useI18n();
  const s = useStaffCopy();
  const { ask, prompt } = useConfirm();
  const { members, invitations, createInvitation, revokeInvitation, removeMember, setAccess } = useProjectMembers(project._id, open, owner);
  const [removing, setRemoving] = useState<{ customerId: Id<"customers">; displayName: string } | null>(null);
  const [removeResult, setRemoveResult] = useState<{ customerId: Id<"customers">; message: string; failed: boolean } | null>(null);
  const [eligible, setEligible] = useState(false);
  const [link, setLink] = useState("");
  const [inviteFor, setInviteFor] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try { await work(); } catch (error) { toast.error(localizeError(error, t)); }
    setBusy(false);
  }
  const onInvite = () => run(async () => {
    if (!eligible) return;
    const created = await createInvitation({ projectId: project._id, eligibilityConfirmed: true, label: inviteFor.trim() || undefined });
    setEligible(false);
    setInviteFor("");
    setLink(`${window.location.origin}/customer/join#invite=${encodeURIComponent(created.secret)}`);
  });
  async function onRevoke(invite: NonNullable<typeof invitations>[number]) {
    if (!invite.expired && !await ask({ title: invite.label ? t("revokeInviteTitle", { name: invite.label }) : t("revokeUnnamedTitle"),
      description: t("revokeInviteBody"), confirmLabel: t("revokeLink") })) return;
    await run(async () => { await revokeInvitation({ invitationId: invite.invitationId }); });
  }
  async function onAccess(member: NonNullable<typeof members>[number]) {
    const disabling = member.status === "active";
    if (disabling && !await ask({ title: t("disableAccessTitle", { name: member.displayName }), description: t("disableAccessBody", { name: member.displayName }),
      confirmLabel: t("disableAccess") })) return;
    await run(async () => {
      await setAccess({ customerId: member.customerId, status: disabling ? "disabled" : "active" });
      toast.success(t("accessUpdated"));
    });
  }
  // Confirmed removal reports beside the member row; a failure keeps that row and its selection.
  const onRemove = async (member: { customerId: Id<"customers">; displayName: string }) => {
    setBusy(true);
    setRemoveResult(null);
    try {
      await removeMember({ projectId: project._id, customerId: member.customerId });
      toast.success(t("memberRemoved", { name: member.displayName }));
    } catch (error) {
      setRemoveResult({ customerId: member.customerId, message: localizeError(error, t), failed: true });
    }
    setBusy(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={next => { if (!next) { setEligible(false); setLink(""); setInviteFor(""); } onOpenChange(next); }}
      title={t("projectMembersTitle", { name: project.name })}
      description={t("projectMembersDescription")}
    >
      {owner ? <section className="space-y-2" aria-labelledby="customer-invite-heading">
        <p id="customer-invite-heading" className="text-sm text-muted-foreground">{t("customerInviteDescription")}</p>
        <Choice className="items-start py-2" checked={eligible} disabled={busy} onChange={event => setEligible(event.target.checked)}>
          {t("confirmCustomerEligibility")}
        </Choice>
        <Field label={t("inviteFor")} hint={t("inviteForHint")}>
          <Input value={inviteFor} maxLength={60} autoComplete="off" disabled={busy} onChange={event => setInviteFor(event.target.value)} />
        </Field>
        <Button busy={busy} type="button" disabled={!eligible} onClick={() => void onInvite()}>
          <Plus />{t("createInviteLink")}
        </Button>
        {link ? <Surface className="space-y-2" role="status">
          <output className="block break-all rounded bg-muted p-2 font-mono text-xs">{link}</output>
          <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success(t("linkCopied")), () => undefined)}>{t("copyLink")}</Button>
        </Surface> : null}
        {invitations?.length ? <>
          <h3 className="text-sm font-medium">{t("invitationsPending", { count: String(invitations.length) })}</h3>
          <Surface as="ul" level="list">
            {invitations.map(invite => <li key={invite.invitationId} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2">
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                {invite.label ?? <span className="text-muted-foreground">{t("inviteUnnamed")}</span>}
                <span className="block text-xs text-muted-foreground">
                  {t(invite.expired ? "inviteDatesExpired" : "inviteDates", { created: dayLabel(language, invite.createdAt), expires: dayLabel(language, invite.expiresAt) })}
                </span>
              </span>
              <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`${t("revokeLink")}: ${invite.label ?? t("inviteUnnamed")}`}
                onClick={() => void onRevoke(invite)}>{t("revokeLink")}</Button>
            </li>)}
          </Surface>
        </> : null}
      </section> : null}
      <div className="mt-4">
        {members === undefined ? (
          <Loading />
        ) : members.length === 0 ? (
          <EmptyState icon={UsersRound} title={t("noMembers")} />
        ) : (
          <Surface as="ul" level="list">
            {members.map((member) => (
              <li key={member.customerId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate text-sm">
                  {member.displayName} <span className="text-muted-foreground">{member.username}</span>
                  {member.status === "disabled" ? <span className="ml-2 text-xs">{t("statusDisabled")}</span> : null}
                </span>
                {owner ? <span className="flex shrink-0 gap-1">
                  <Button type="button" variant="ghost" size="sm" disabled={busy}
                    onClick={() => void onAccess(member)}>
                    {t(member.status === "active" ? "disableAccess" : "enableAccess")}
                  </Button>
                  <IconButton disabled={busy}
                    label={t("removeMember", { name: member.displayName })}
                    onClick={() => setRemoving(member)}>
                    <Trash2 />
                  </IconButton>
                </span> : null}
                {removeResult?.customerId === member.customerId ? <Notice className="basis-full">{removeResult.message}</Notice> : null}
              </li>
            ))}
          </Surface>
        )}
      </div>
      <AlertDialog open={removing !== null} onOpenChange={next => { if (!next) setRemoving(null); }}
        title={removing ? s.removeTitle(removing.displayName, `${project.name} (${project.key})`) : s.removeConfirm}
        description={s.removeBody} confirmLabel={s.removeConfirm}
        onConfirm={() => { const member = removing; setRemoving(null); if (member) void onRemove(member); }} />
      {prompt}
    </Dialog>
  );
}
