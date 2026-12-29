/** What the staff list needs of Requests once somebody uses it: the filter by kind, and why work cannot start. */
import { toast } from "sonner";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useCopy, type Language } from "@/lib/i18n";
import { TICKET_KINDS, type StartNeed, type TicketKind } from "../../../shared/request";
import { quoteStaffCopy } from "./staff-copy";

export function KindFilterField({ value, onChange }: { value?: TicketKind; onChange: (kind: TicketKind | undefined) => void }) {
  const copy = useCopy(quoteStaffCopy);
  return <Field label={copy.filter}>
    <Select value={value ?? ""} onChange={event => onChange(TICKET_KINDS.find(item => item === event.target.value))}>
      <option value="">{copy.anyKind}</option>
      {TICKET_KINDS.map(item => <option key={item} value={item}>{copy[item]}</option>)}
    </Select>
  </Field>;
}

/** "Start work" on a Request that is not agreed yet says what is missing, and changes nothing. */
export function startBlocked(reference: string, needs: readonly StartNeed[], language: Language, { open, description }: { open?: () => void; description?: string } = {}) {
  const copy = quoteStaffCopy[language];
  toast.info(`${reference} · ${copy.startBlocked(needs.map(need => copy.needs[need]).join(", "))}`, { id: `start-blocked-${reference}`, description, ...(open && { action: { label: copy.open, onClick: open } }) });
}
