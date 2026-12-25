/** Staff only, and apart from project-controls.tsx so customers never download it. */
import { lazy, Suspense, useEffect, useId, useState, type FormEvent } from "react";
import { useCreateProject, useProjectMembers, useProjects } from "@/app/adapter";
import { toast } from "sonner";
import { Link2, Plus, Send, Trash2, UserRound, UsersRound } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { projectKeyExample, suggestProjectKey } from "../../shared/ticket-numbers";
import { onProjectOpened } from "@/components/project-controls";
import { useInvitationLink } from "@/components/use-invitation-link";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { useConfirm } from "@/components/ui/confirm";
import { dayLabel } from "@/lib/activity-time";
import { useStaffCopy } from "@/lib/staff-copy";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { PictureSteps } from "@/components/ui/picture-steps";
import { Rows, Section } from "@/components/ui/section";
import { localizeError, useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";

const ShareApps = lazy(() => import("@/features/pages/share-apps").then(module => ({ default: module.ShareApps })));

/** Names the notice, so that the next dialog can take it away instead of standing under it. */
const PROJECT_CREATED = "project-created";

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
  const projects = useProjects();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const example = projectKeyExample(key);
  // A single letter can still become a key, so it waits for the button.
  const problem = keyError || (!/^\s*(?:[A-Z][A-Z0-9]{0,9}\s*)?$/.test(key) ? s.keyRule : "");

  useEffect(() => {
    if (open) return;
    setName("");
    setKey("");
    setKeyEdited(false);
    setKeyError("");
  }, [open]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!example) { setKeyError(s.keyRule); return; }
    setBusy(true);
    let createdKey: string | null = null;
    try {
      const project = await createProject({ name, key });
      onProjectOpened(project.key, () => toast.success(t("projectCreated", { key: project.key }), { id: PROJECT_CREATED }));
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
              if (!keyEdited) setKey(suggestProjectKey(event.target.value, projects?.map(project => project.key)));
            }}
          />
        </Field>
        <Field label={t("projectKey")} hint={problem === s.keyRule ? undefined : s.keyRule} error={problem && <span role="alert">{problem}</span>}>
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
            {problem ? null : example ? s.keyPreview(example) : s.keyInvalid}
          </span>
        </Field>
        <DialogFooter busy={busy} onCancel={() => onOpenChange(false)}>
          <Button busy={busy} type="submit" disabled={!name.trim() || !key.trim()}>
            <Plus />
            {busy ? t("creatingProject") : t("createProject")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** The button that made the link is off again by now, so focus goes to what it made. */
function focusLink(node: HTMLElement | null) { node?.focus(); }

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
  const [link, setLink] = useInvitationLink(invitations);
  const [inviteFor, setInviteFor] = useState("");
  const [busy, setBusy] = useState(false);
  const needsCheck = useId();

  useEffect(() => { if (open) toast.dismiss(PROJECT_CREATED); }, [open]);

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
    setLink({ id: created.invitationId, url: `${window.location.origin}/customer/join#invite=${encodeURIComponent(created.secret)}` });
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
      onOpenChange={next => { if (!next) { setEligible(false); setLink(null); setInviteFor(""); } onOpenChange(next); }}
      title={t("projectMembersTitle", { name: project.name })}
      description={t("projectMembersDescription")}
    >
      {owner ? <section className="space-y-2" aria-label={t("createInviteLink")}>
        <PictureSteps note={t("customerInviteDescription")} steps={[
          { icon: Link2, label: t("inviteStepLink") }, { icon: Send, label: t("inviteStepSend") }, { icon: UserRound, label: t("inviteStepJoin") },
        ]} />
        <Choice className="items-start py-2" checked={eligible} disabled={busy} onChange={event => setEligible(event.target.checked)}>
          {t("confirmCustomerEligibility")}
        </Choice>
        <Field label={t("inviteFor")} hint={t("inviteForHint")}>
          <Input value={inviteFor} maxLength={60} autoComplete="off" disabled={busy} onChange={event => setInviteFor(event.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button busy={busy} type="button" disabled={!eligible} aria-describedby={eligible || busy || link ? undefined : needsCheck} onClick={() => void onInvite()}>
            <Plus />{t("createInviteLink")}
          </Button>
          {!eligible && !busy && !link && <p id={needsCheck} className="text-xs text-muted-foreground">{s.inviteNeedsCheck}</p>}
        </div>
        {link ? <Section key={link.id} className="space-y-2" role="status" tabIndex={-1} ref={focusLink}>
          <output className="block break-all font-mono text-xs">{link.url}</output>
          <Suspense fallback={<div className="h-20" />}><ShareApps url={link.url} name={t("projectInviteMessage", { project: project.name })} /></Suspense>
        </Section> : null}
        {invitations?.length ? <>
          <h3 className="text-sm font-medium">{t("invitationsPending", { count: String(invitations.length) })}</h3>
          <Rows>
            {invitations.map(invite => <li key={invite.invitationId} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
              <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                {invite.label ?? <span className="text-muted-foreground">{t("inviteUnnamed")}</span>}
                <span className="block text-xs text-muted-foreground">
                  {t(invite.expired ? "inviteDatesExpired" : "inviteDates", { created: dayLabel(language, invite.createdAt), expires: dayLabel(language, invite.expiresAt) })}
                </span>
              </span>
              <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`${t("revokeLink")}: ${invite.label ?? t("inviteUnnamed")}`}
                onClick={() => void onRevoke(invite)}>{t("revokeLink")}</Button>
            </li>)}
          </Rows>
        </> : null}
      </section> : null}
      <div className="mt-4">
        {members === undefined ? (
          <Loading />
        ) : members.length === 0 ? (
          <EmptyState icon={UsersRound} title={t("noMembers")} />
        ) : (
          <Rows>
            {members.map((member) => (
              <li key={member.customerId} className="flex flex-wrap items-center justify-between gap-3 py-2">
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
          </Rows>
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
