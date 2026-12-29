import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import type { ProjectSummary } from "@/lib/types";
import { useCustomerActions, useCustomers, useWhatStays, type CustomerPage } from "./adapters/customers";
import { CustomerPicker } from "./customer-picker";
import { useCustomersCopy } from "./customers-copy";
import type { Picked } from "./ticket-about";
import { useCustomerTask } from "./use-customer-task";

/** Another customer for a person. It says what they and others can read afterwards, before the Owner does it. */
export function MovePerson({ project, from, person, close }: { project: ProjectSummary; from: CustomerPage; person: CustomerPage["people"][number]; close: () => void }) {
  const copy = useCustomersCopy();
  const customers = useCustomers(project._id)?.customers;
  const { move } = useCustomerActions();
  const { busy, error, run, clear } = useCustomerTask();
  const [to, setTo] = useState<Picked | null>(null);
  const [typing, setTyping] = useState(false);
  // A customer that was made for this one person leaves nobody behind, so their things go along.
  const [bring, setBring] = useState(from.people.length === 1);
  const stays = useWhatStays(project._id, person.personId), known = stays !== undefined;
  const after = to && [
    copy.movedReads(person.name, to.name),
    ...(bring ? [copy.bringYes(to.name), stays && (stays.count > 0 || stays.more) && copy.bringStays(stays.count, stays.more, from.name)] : [copy.bringNo(from.name), stays?.chats && copy.chatStays(from.name)]),
    copy.reportsStay(from.name),
  ].filter(Boolean).join(" ");
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!to || !known || !await run(() => move({ projectId: project._id, personId: person.personId, to: to.businessId ? { businessId: to.businessId } : { name: to.name }, bring }))) return;
    toast.success(copy.moved(person.name, to.name));
    close();
  }
  return <Dialog open onOpenChange={() => { if (!busy) close(); }} size="sm" title={copy.moveTitle(person.name)} description={from.name}>
    <form className="grid gap-3" onSubmit={event => void save(event)}>
      <CustomerPicker projectId={project._id} customers={customers} value={to} label={copy.moveTo} except={from.businessId} disabled={busy} autoFocus onTyping={setTyping} onChange={next => { clear(); setTo(next); }} />
      <Choice checked={bring} disabled={busy} onChange={event => setBring(event.target.checked)}>{copy.bring}</Choice>
      <p role="status" className="text-xs text-muted-foreground">{after}</p>
      {error && <Notice>{error}</Notice>}
      <DialogFooter onCancel={close} busy={busy}><Button busy={busy} disabled={!typing && (!to || !known)}>{copy.moveNow}</Button></DialogFooter>
    </form>
  </Dialog>;
}
