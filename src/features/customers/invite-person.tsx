import { lazy, Suspense, useId, useState } from "react";
import { Link2, Plus, Send, UserRound } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { useConfirm } from "@/components/ui/confirm";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { PictureSteps } from "@/components/ui/picture-steps";
import { Rows, Section } from "@/components/ui/section";
import { useInvitationLink, withExpiry } from "@/components/use-invitation-link";
import { dayLabel } from "@/lib/activity-time";
import { useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { useMinute } from "@/lib/use-minute";
import type { ProjectSummary } from "@/lib/types";
import type { Invitation, usePeopleActions } from "./adapters/customers";
import { useCustomersCopy } from "./customers-copy";
import { useCustomerTask } from "./use-customer-task";

const ShareApps = lazy(() => import("@/features/pages/share-apps").then(module => ({ default: module.ShareApps })));
type People = ReturnType<typeof usePeopleActions>;

/** The button that made the link is off again by now, so focus goes to what it made. */
function focusLink(node: HTMLElement | null) { node?.focus(); }

/** A link that lets one person in, for this customer or as a new one. */
export function InvitePerson({ project, people, customer }: { project: ProjectSummary; people: People; customer?: { businessId: Id<"businesses">; name: string } }) {
  const { t } = useI18n();
  const s = useStaffCopy(), copy = useCustomersCopy();
  const { busy, error, run } = useCustomerTask();
  const [eligible, setEligible] = useState(false);
  const [label, setLabel] = useState("");
  const [link, setLink] = useInvitationLink(people.invitations);
  const needsCheck = useId();
  const make = () => run(async () => {
    const created = await people.invite({ projectId: project._id, eligibilityConfirmed: true, label: label.trim() || undefined, businessId: customer?.businessId });
    setEligible(false);
    setLabel("");
    setLink({ id: created.invitationId, url: `${window.location.origin}/customer/join#invite=${encodeURIComponent(created.secret)}` });
  });
  return <section className="space-y-2 pb-2" aria-label={t("createInviteLink")}>
    <PictureSteps note={<>{t("customerInviteDescription")} {customer ? copy.inviteTo(customer.name) : copy.inviteNew}</>} steps={[
      { icon: Link2, label: t("inviteStepLink") }, { icon: Send, label: t("inviteStepSend") }, { icon: UserRound, label: t("inviteStepJoin") },
    ]} />
    <Choice className="items-start py-2" checked={eligible} disabled={busy} onChange={event => setEligible(event.target.checked)}>{t("confirmCustomerEligibility")}</Choice>
    <Field label={t("inviteFor")} hint={t("inviteForHint")}>
      <Input value={label} maxLength={60} autoComplete="off" disabled={busy} onChange={event => setLabel(event.target.value)} />
    </Field>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button busy={busy} type="button" disabled={!eligible} aria-describedby={eligible || busy || link ? undefined : needsCheck} onClick={() => void make()}><Plus />{t("createInviteLink")}</Button>
      {!eligible && !busy && !link && <p id={needsCheck} className="text-xs text-muted-foreground">{s.inviteNeedsCheck}</p>}
    </div>
    {error && <Notice>{error}</Notice>}
    {link ? <Section key={link.id} className="space-y-2" role="status" tabIndex={-1} ref={focusLink}>
      <output className="block break-all font-mono text-xs">{link.url}</output>
      <Suspense fallback={<div className="h-20" />}><ShareApps url={link.url} name={t("projectInviteMessage", { project: project.name })} /></Suspense>
    </Section> : null}
  </section>;
}

/** Links nobody has used yet. */
export function PendingInvitations({ people, invitations: listed, nameOf }: { people: People; invitations?: Invitation[]; nameOf?: (businessId?: string) => string | undefined }) {
  const { t, language } = useI18n();
  const { ask, prompt } = useConfirm();
  const { busy, error, run } = useCustomerTask();
  const invitations = withExpiry(listed ?? [], useMinute());
  async function revoke(invite: Invitation) {
    if (!invite.expired && !await ask({ title: invite.label ? t("revokeInviteTitle", { name: invite.label }) : t("revokeUnnamedTitle"),
      description: t("revokeInviteBody"), confirmLabel: t("revokeLink") })) return;
    await run(() => people.revoke({ invitationId: invite.invitationId }));
  }
  if (!invitations.length) return prompt;
  return <div className="space-y-1">
    <h3 className="text-sm font-medium">{t("invitationsPending", { count: String(invitations.length) })}</h3>
    <Rows>{invitations.map(invite => <li key={invite.invitationId} className="flex flex-wrap items-center justify-between gap-x-3 px-1 py-1.5">
      <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
        {invite.label ?? <span className="text-muted-foreground">{t("inviteUnnamed")}</span>}{nameOf?.(invite.businessId) && ` · ${nameOf(invite.businessId)}`}
        <span className="block text-xs text-muted-foreground">
          {t(invite.expired ? "inviteDatesExpired" : "inviteDates", { created: dayLabel(language, invite.createdAt), expires: dayLabel(language, invite.expiresAt) })}
        </span>
      </span>
      <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`${t("revokeLink")}: ${invite.label ?? t("inviteUnnamed")}`} onClick={() => void revoke(invite)}>{t("revokeLink")}</Button>
    </li>)}</Rows>
    {error && <Notice>{error}</Notice>}
    {prompt}
  </div>;
}
