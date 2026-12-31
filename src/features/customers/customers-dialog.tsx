import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowLeftRight, Ban, ChevronRight, CircleCheck, Ellipsis, Link2, MessageCircle, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { TicketUpdated } from "@/components/ticket-facts";
import { TicketList, TicketRow } from "@/components/ticket-row";
import { statusMeta } from "@/components/ticket-status";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useMenuAction } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Rows, Section } from "@/components/ui/section";
import { useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { useStaffCopy } from "@/lib/staff-copy";
import type { ProjectSummary } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { monthStart } from "../../../shared/customer-report";
import { businessNameKey, CUSTOMERS_LIMIT } from "../../../shared/customers";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useCustomer, useCustomerActions, useCustomerLatest, useCustomersWithEverybody, usePeopleActions, type CustomerPage, type CustomerRow } from "./adapters/customers";
import { findCustomers } from "./customer-picker";
import { useCustomersCopy } from "./customers-copy";
import { InvitePerson, PendingInvitations } from "./invite-person";
import { MovePerson } from "./move-person";
import { useCustomerTask } from "./use-customer-task";

type Member = CustomerPage["people"][number];
type Going = { project: ProjectSummary; owner: boolean };
const row = "flex min-h-control w-full items-center gap-3 px-1 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
/** A short list needs no search field. */
const SEARCH_FROM = 9;

/** The customers of a Project: who the work is for. One opens its page. */
export function CustomersDialog({ project, owner, first, close, showTickets, openTicket }: Going & {
  /** The customer whose page opens at once. */
  first?: string;
  close: () => void;
  showTickets: (businessId: Id<"businesses">) => void;
  openTicket: (id: Id<"tickets">) => void;
}) {
  const { t } = useI18n();
  const copy = useCustomersCopy();
  const [open, setOpen] = useState(first);
  const [renaming, setRenaming] = useState(false);
  const customer = useCustomer(project._id, open, monthStart(useMinute()));
  // The notice that the Project was made names its next step, which is here.
  useEffect(() => { toast.dismiss("project-created"); }, []);
  const back = () => {
    setRenaming(false);
    setOpen(undefined);
    // The row takes the focus back once the list is there again.
    requestAnimationFrame(() => document.getElementById(`customer-${open}`)?.focus());
  };
  return <Dialog open onOpenChange={close} mobileFullScreen
    title={open ? customer?.name ?? copy.customer : t("projectMembersTitle", { name: project.name })} description={open ? undefined : t("projectMembersDescription")}
    actions={open && customer ? <IconButton label={copy.rename} aria-expanded={renaming} onClick={() => setRenaming(!renaming)}><Pencil /></IconButton> : undefined}>
    {open === undefined ? <CustomerList project={project} owner={owner} show={setOpen} /> : <div className="space-y-4">
      <Button type="button" size="sm" variant="ghost" className="-ms-1.5 text-muted-foreground" autoFocus onClick={back}><ArrowLeft aria-hidden />{copy.everyCustomer}</Button>
      {customer === undefined ? <Loading rows={3} /> : customer === null ? <EmptyState title={copy.gone} />
        : <OneCustomer key={open} customer={customer} project={project} owner={owner} renaming={renaming} endRename={() => setRenaming(false)} showTickets={showTickets} openTicket={openTicket} />}
    </div>}
  </Dialog>;
}

function CustomerList({ project, owner, show }: Going & { show: (businessId: string) => void }) {
  const { t } = useI18n();
  const s = useStaffCopy(), copy = useCustomersCopy();
  const list = useCustomersWithEverybody(project._id), customers = list?.customers;
  const people = usePeopleActions(project._id, owner);
  const { create } = useCustomerActions();
  const [typed, setTyped] = useState("");
  const [chosen, setChosen] = useState<"invite" | "name" | null>();
  // An empty Project starts with the invitation.
  const adding = chosen === undefined && owner && customers?.length === 0 ? "invite" : chosen;
  const toggle = (part: "invite" | "name") => setChosen(adding === part ? null : part);
  const key = businessNameKey(typed);
  /** A username is shown where it is what was looked for. */
  const nameIn = ({ name, username, disabled }: CustomerRow["people"][number]) => [name, key && !businessNameKey(name).includes(key) && username?.includes(key) && username, disabled && `(${t("statusDisabled")})`].filter(Boolean).join(" ");
  const nameOf = (id?: string) => customers?.find(item => item.businessId === id)?.name;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-1.5">
      {owner && <Button type="button" size="sm" variant={adding === "invite" ? "default" : "outline"} aria-expanded={adding === "invite"} onClick={() => toggle("invite")}><Link2 aria-hidden />{s.inviteCustomer}</Button>}
      <Button type="button" size="sm" variant={adding === "name" ? "default" : "outline"} aria-expanded={adding === "name"} onClick={() => toggle("name")}><Plus aria-hidden />{copy.addCustomer}</Button>
    </div>
    {adding === "invite" && <InvitePerson project={project} people={people} />}
    {adding === "name" && <NameForm label={copy.addCustomer} close={() => setChosen(null)} save={async name => { show((await create({ projectId: project._id, name })).businessId); }} />}
    {owner && <PendingInvitations people={people} invitations={people.invitations} nameOf={nameOf} />}
    {customers && customers.length >= SEARCH_FROM && <Input type="search" aria-label={copy.find} placeholder={copy.search} value={typed} onChange={event => setTyped(event.target.value)} />}
    {!customers ? <Loading rows={3} /> : !customers.length ? <EmptyState icon={UsersRound} title={t("noMembers")} /> : <Rows>
      {findCustomers(customers, typed).map(item => <li key={item.businessId}>
        <button type="button" id={`customer-${item.businessId}`} className={row} onClick={() => show(item.businessId)}>
          <span className="min-w-0 flex-1 truncate"><span className="font-medium">{item.name}</span>
            {item.people.length > 0 && <span className="text-muted-foreground"> {item.people.map(nameIn).join(", ")}</span>}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{copy.openTickets(item.open)}</span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </li>)}
    </Rows>}
    {typed && customers && !findCustomers(customers, typed).length && <p role="status" className="text-control text-muted-foreground">{copy.noMatch}</p>}
    {list?.more && <p className="text-xs text-muted-foreground">{copy.moreCustomers}</p>}
  </div>;
}

function NameForm({ label, hint, value = "", save, close }: { label: string; hint?: string; value?: string; save: (name: string) => Promise<void>; close: () => void }) {
  const copy = useCustomersCopy();
  const [name, setName] = useState(value);
  const { busy, error, run, clear } = useCustomerTask();
  return <form aria-label={label} className="grid gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); if (name.trim()) void run(() => save(name)).then(done => { if (done) close(); }); }}>
    <Field label={copy.name} hint={hint} error={error && <span role="alert">{error}</span>}>
      <Input value={name} maxLength={CUSTOMERS_LIMIT.name} autoFocus autoComplete="off" onChange={event => { clear(); setName(event.target.value); }} />
    </Field>
    <DialogFooter onCancel={close} busy={busy}><Button type="submit" busy={busy} disabled={!name.trim()}>{copy.save}</Button></DialogFooter>
  </form>;
}

function OneCustomer({ customer, project, owner, renaming, endRename, showTickets, openTicket }: Going & {
  customer: CustomerPage; renaming: boolean; endRename: () => void;
  showTickets: (businessId: Id<"businesses">) => void; openTicket: (id: Id<"tickets">) => void;
}) {
  const { t, language } = useI18n();
  const copy = useCustomersCopy();
  const now = useMinute();
  const { rename } = useCustomerActions();
  const people = usePeopleActions(project._id, owner);
  const latest = useCustomerLatest(project._id, customer.businessId)?.page;
  const [inviting, setInviting] = useState(false);
  const { businessId, name, contact } = customer;
  const invitations = people.invitations?.filter(invite => invite.businessId === businessId);
  return <>
    {renaming && <NameForm label={copy.rename} hint={copy.nameHint} value={name} close={endRename} save={async next => { await rename({ projectId: project._id, businessId, name: next }); }} />}
    <p className="text-sm">{[copy.openTickets(customer.open), copy.fixed(customer.fixed, customer.fixedMore), contact && copy.contact(formatRelativeTime(contact.at, now, language), copy.how[contact.via])].filter(Boolean).join(" · ")}</p>
    <Section as="section" className="space-y-1">
      <div className="flex min-h-control-sm items-center justify-between gap-2"><h3 className="text-sm font-semibold">{copy.tickets}</h3>
        {!!latest?.length && <Button type="button" size="sm" variant="text" onClick={() => showTickets(businessId)}>{copy.allTickets}</Button>}</div>
      {!latest ? <Loading rows={2} /> : !latest.length ? <p className="text-control text-muted-foreground">{copy.noTickets}</p> : <TicketList className="border-b-0">
        {latest.map(item => {
          const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
          return <li key={item._id}><TicketRow id={item._id} status={item.status} statusLabel={t(statusMeta(item.status).labelKey)} title={item.title} emphasis={false}
            label={`${t("viewTicket", { ticket: reference })} · ${item.title}`} reference={reference} time={<TicketUpdated item={item} />} onSelect={openTicket} /></li>;
        })}
      </TicketList>}
    </Section>
    <Section as="section" className="space-y-1">
      <div className="flex min-h-control-sm items-center justify-between gap-2"><h3 className="text-sm font-semibold">{copy.people}</h3>
        {owner && <Button type="button" size="sm" variant="text" aria-expanded={inviting} onClick={() => setInviting(!inviting)}><Link2 aria-hidden />{copy.invite}</Button>}</div>
      {inviting && <InvitePerson project={project} people={people} customer={customer} />}
      <People customer={customer} project={project} owner={owner} people={people} />
      {owner && <PendingInvitations people={people} invitations={invitations} />}
    </Section>
    {customer.groups.length > 0 && <Section as="section" className="space-y-1">
      <h3 className="text-sm font-semibold">{copy.groups}</h3>
      <ul className="space-y-1 text-sm">{customer.groups.map(chat => <li key={chat.chatId} className="flex items-center gap-2"><MessageCircle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{chat.name ?? (chat.kind === "user" ? copy.unnamedChat : copy.unnamedGroup)}</span></li>)}</ul>
    </Section>}
  </>;
}

function People({ customer, project, owner, people }: Going & { customer: CustomerPage; people: ReturnType<typeof usePeopleActions> }) {
  const { t } = useI18n();
  const s = useStaffCopy(), copy = useCustomersCopy();
  const { ask, prompt } = useConfirm();
  const { busy, error, run } = useCustomerTask();
  const [moving, setMoving] = useState<Member>();
  async function access({ personId, name, status }: Member) {
    const disabling = status === "active";
    if (disabling && !await ask({ title: t("disableAccessTitle", { name }), description: t("disableAccessBody", { name }), confirmLabel: t("disableAccess") })) return;
    if (await run(() => people.setAccess({ customerId: personId, status: disabling ? "disabled" : "active" }))) toast.success(t("accessUpdated"));
  }
  async function remove({ personId, name }: Member) {
    if (!await ask({ title: s.removeTitle(name, `${project.name} (${project.key})`), description: s.removeBody, confirmLabel: s.removeConfirm })) return;
    if (await run(() => people.remove({ projectId: project._id, customerId: personId }))) toast.success(t("memberRemoved", { name }));
  }
  if (!customer.people.length) return <p className="text-control text-muted-foreground">{copy.noPeople}</p>;
  return <>
    <Rows className="border-b-0">{customer.people.map(person => <li key={person.personId} className="flex min-h-control items-center justify-between gap-3 px-1 py-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm"><span className="min-w-0 [overflow-wrap:anywhere]">{person.name} <span className="text-muted-foreground">{person.username}</span></span>
        {person.status === "disabled" ? <Chip tone="amber">{t("statusDisabled")}</Chip> : !person.inProject && <Chip>{copy.notHere(project.key)}</Chip>}</span>
      {owner && <PersonMenu person={person} busy={busy} move={() => setMoving(person)} access={() => void access(person)} remove={() => void remove(person)} />}
    </li>)}</Rows>
    {error && <Notice>{error}</Notice>}
    {moving && <MovePerson project={project} from={customer} person={moving} close={() => setMoving(undefined)} />}
    {prompt}
  </>;
}

/** What only the Owner does with a person. */
function PersonMenu({ person, busy, move, access, remove }: { person: Member; busy: boolean; move: () => void; access: () => void; remove: () => void }) {
  const { t } = useI18n();
  const copy = useCustomersCopy();
  const { root, setTrigger, run } = useMenuAction();
  const active = person.status === "active";
  return <DropdownMenu {...root}>
    <DropdownMenuTrigger ref={setTrigger} render={<IconButton size="sm" className="shrink-0" busy={busy} label={copy.forPerson(person.name)} />}><Ellipsis /></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-60">
      <DropdownMenuItem onClick={() => run(move)}><ArrowLeftRight aria-hidden />{copy.move}</DropdownMenuItem>
      {person.inProject && <DropdownMenuItem onClick={() => run(remove)}><Trash2 aria-hidden />{t("removeMember", { name: person.name })}</DropdownMenuItem>}
      <DropdownMenuItem variant={active ? "destructive" : "default"} onClick={() => run(access)}>{active ? <Ban aria-hidden /> : <CircleCheck aria-hidden />}{t(active ? "disableAccess" : "enableAccess")}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}
