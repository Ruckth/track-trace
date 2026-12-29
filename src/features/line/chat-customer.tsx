import { lazy, Suspense, useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { useCustomers } from "@/features/customers/adapters/customers";
import { customerArg, type Picked } from "@/features/customers/ticket-about";
import type { LineChat } from "./adapters/convex";
import { useLineCopy } from "./line-copy";
import { chatCustomer } from "./line-task";

const CustomerPicker = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.CustomerPicker })));

/** Whose chat it is. Untouched, it is saved as it was. */
export function useChatCustomer(chat: LineChat) {
  const [mine, setMine] = useState<Picked | null>();
  const person = chat.ownerCustomerId && !chat.personMoved ? { personId: chat.ownerCustomerId, name: chat.personName ?? "" } : undefined;
  const saved: Picked | null = chat.businessId ? { businessId: chat.businessId, name: chat.customerName ?? "", person } : person ? { name: person.name } : null;
  const here = mine === undefined || mine?.businessId === chat.businessId;
  return { moved: here && chat.personMoved ? chat.personName : undefined, picked: mine === undefined ? saved : mine, pick: setMine, settings: mine === undefined ? chatCustomer(chat) : mine ? { customer: customerArg(mine) } : {} };
}

/** The customer the chat belongs to, and who of its people the bot writes issues for. */
export function ChatCustomer({ projectId, value, onChange, label, moved, disabled }: {
  /** Who stood for the chat and is with another customer now. */
  moved?: string;
  projectId: Id<"projects">; value: Picked | null; onChange: (value: Picked | null) => void; label: string; disabled?: boolean;
}) {
  const copy = useLineCopy();
  const customers = useCustomers(projectId)?.customers;
  return <div className="grid gap-1">
    <Suspense fallback={<div className="h-14" />}>
      <CustomerPicker projectId={projectId} customers={customers} value={value} onChange={onChange} label={label} withPerson disabled={disabled} />
    </Suspense>
    {value?.businessId && !value.person && <p role="status" className="text-xs text-muted-foreground">{moved && `${copy.personMoved(moved)} `}{copy.needsPerson}</p>}
  </div>;
}
