import { useSyncExternalStore } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { TOLD_VIA } from "../../../shared/customers";
import { useCustomers } from "./adapters/customers";
import { CustomerPicker } from "./customer-picker";
import { useCustomersCopy } from "./customers-copy";
import { aboutOf, changeAbout, onAbout, type TicketAbout } from "./ticket-about";


/** Who a new Ticket is for, and how they told us. Both can stay empty. */
export function CustomerFields({ draft, projectId, disabled, restricted }: { draft: object; projectId: Id<"projects">; disabled: boolean; restricted: boolean }) {
  const copy = useCustomersCopy();
  const customers = useCustomers(projectId)?.customers;
  const { customer, toldVia } = useSyncExternalStore(onAbout, () => aboutOf(draft));
  const change = (part: Partial<TicketAbout>) => changeAbout(draft, part);
  return <div className="grid gap-1">
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <CustomerPicker projectId={projectId} customers={customers} value={customer} label={copy.forWhom} withPerson disabled={disabled} onChange={next => change({ customer: next })} />
      <div role="group" aria-label={copy.told} className="grid content-start gap-1">
        <span aria-hidden className="text-control font-medium">{copy.told}</span>
        <div className="flex min-h-control items-center gap-1.5">
          {TOLD_VIA.map(way => <Button key={way} type="button" size="sm" variant={toldVia === way ? "default" : "outline"} aria-pressed={toldVia === way} disabled={disabled}
            onClick={() => change({ toldVia: toldVia === way ? undefined : way })}>{copy.via[way]}</Button>)}
        </div>
      </div>
    </div>
    {/* Whoever is chosen reads what is written here. */}
    {customer && <p role="status" className="text-xs text-muted-foreground">{!restricted ? copy.allRead(customer.name) : customer.person ? copy.oneReads(customer.person.name) : copy.noneRead}</p>}
  </div>;
}
