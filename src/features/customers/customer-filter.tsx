import { X } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button, IconButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useCustomers } from "./adapters/customers";
import { useCustomersCopy } from "./customers-copy";

/** One customer's Tickets only. The browser's own list also jumps to a name that is typed. */
export function CustomerFilter({ projectId, value, onChange }: { projectId: Id<"projects">; value?: string; onChange: (value: string | undefined) => void }) {
  const copy = useCustomersCopy();
  const customers = useCustomers(projectId)?.customers;
  return <Field label={copy.customer}>
    <Select value={value ?? ""} disabled={!customers} onChange={event => onChange(event.target.value || undefined)}>
      <option value="">{copy.everyCustomer}</option>
      {customers?.map(row => <option key={row.businessId} value={row.businessId}>{row.name}</option>)}
    </Select>
  </Field>;
}

/** Names the customer a list is narrowed to. It opens the customer, or goes back to everybody. */
export function CustomerInList({ projectId, value, onOpen, onClear }: { projectId: Id<"projects">; value: string; onOpen: () => void; onClear: () => void }) {
  const copy = useCustomersCopy();
  const customers = useCustomers(projectId)?.customers, name = customers?.find(row => row.businessId === value)?.name;
  if (!customers) return null;
  return <span className="flex min-w-0 items-center">
    <Button type="button" size="sm" variant="text" className="min-w-0" disabled={!name} hint={copy.showCustomer} onClick={onOpen}><span className="truncate">{name ?? copy.gone}</span></Button>
    <IconButton size="sm" label={copy.clear} onClick={onClear}><X /></IconButton>
  </span>;
}
