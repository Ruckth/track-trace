import { useEffect, useState, type ComponentProps } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, Plus } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Field, useFieldControl } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { businessNameKey, CUSTOMERS_LIMIT } from "../../../shared/customers";
import { useCustomersElsewhere, type CustomerRow } from "./adapters/customers";
import { useCustomersCopy } from "./customers-copy";
import type { Picked } from "./ticket-about";

type Person = CustomerRow["people"][number];
type Item = { id: string; name: string; businessId?: Id<"businesses">; people: Person[]; kind: "here" | "elsewhere" | "new" | "loading" };
const sameItem = (a: Item, b: Item) => a.id === b.id;
/** Stands in the list until the names are there. An empty list would lose the mark on its first row, and the names that come in would get none. */
const waiting: Item[] = [{ id: "loading", name: "", people: [], kind: "loading" }];
/** Words typed quickly ask the server once. */
function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/** The Combobox gives its input an id of its own, so it is given the one that the label of the Field names. */
function NameInput(props: ComponentProps<typeof Input>) {
  const { id } = useFieldControl<{ id?: string }>({});
  return <Combobox.Input id={id} render={<Input {...props} />} onKeyDown={event => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // The Combobox lets Enter send the form while no name is marked, so quick typing would save the Ticket without its customer.
    event.preventDefault();
    if (!event.currentTarget.getAttribute("aria-activedescendant")) event.preventBaseUIHandler();
  }} />;
}

/** Everybody who can be chosen for what was typed: by the customer's name, or by one of its people. */
export function findCustomers(customers: readonly CustomerRow[], typed: string) {
  const key = businessNameKey(typed), has = (name: string) => businessNameKey(name).includes(key);
  return key ? customers.filter(row => has(row.name) || row.people.some(person => has(person.name))) : [...customers];
}
/** Their only person stands for them, and so does the one whose name was typed. */
export function personFor(row: Pick<CustomerRow, "name" | "people">, typed: string) {
  const key = businessNameKey(typed);
  const named = key && !businessNameKey(row.name).includes(key) ? row.people.filter(person => businessNameKey(person.name).includes(key)) : row.people;
  return named.length === 1 ? named[0] : undefined;
}

/** Finds a customer by its name or a person's name, or adds one under the name that was typed. */
export function CustomerPicker({ projectId, customers, value, onChange, label, labelHidden, disabled, withPerson = false, mayAdd = true, autoFocus, except }: {
  projectId: Id<"projects">;
  /** Undefined while it loads. The field takes words already, and nobody is offered as new before it is known who is there. */
  customers: CustomerRow[] | undefined;
  value: Picked | null;
  onChange: (value: Picked | null) => void;
  label: string;
  labelHidden?: boolean;
  disabled?: boolean;
  /** Also asks which of its people, once the customer has some. */
  withPerson?: boolean;
  /** New names, and customers of other Projects. */
  mayAdd?: boolean;
  autoFocus?: boolean;
  /** Not offered, such as the customer somebody is moved away from. */
  except?: Id<"businesses">;
}) {
  const { t } = useI18n();
  const copy = useCustomersCopy();
  // What was typed since the last choice. The words of the choice itself look for nothing.
  const [typed, setTyped] = useState("");
  const search = useSettled(typed.trim());
  const elsewhere = useCustomersElsewhere(projectId, mayAdd ? search : "");
  const here = findCustomers(customers ?? [], typed).filter(row => row.businessId !== except);
  const key = businessNameKey(typed), named = (row: { name: string }) => businessNameKey(row.name) === key;
  const others = key && search ? elsewhere ?? [] : [];
  const items: Item[] = !customers ? waiting : [
    ...here.map(row => ({ id: row.businessId, businessId: row.businessId, name: row.name, people: row.people, kind: "here" as const })),
    ...others.filter(row => row.businessId !== except).map(row => ({ id: row.businessId, businessId: row.businessId, name: row.name, people: [], kind: "elsewhere" as const })),
    ...(mayAdd && key && !customers.some(named) && !others.some(named) ? [{ id: "new", name: typed.trim(), people: [], kind: "new" as const }] : []),
  ];
  const chosen: Item | null = value && { id: value.businessId ?? "new", businessId: value.businessId, name: value.name, people: [], kind: value.businessId ? "here" : "new" };
  const people = withPerson && value?.businessId ? customers?.find(row => row.businessId === value.businessId)?.people ?? [] : [];
  // Somebody who left the Project still stands on the Ticket until another one is chosen.
  const former = value?.person && !people.some(person => person.personId === value.person?.personId) ? value.person : undefined;
  const asksPerson = withPerson && (people.length > 0 || former);
  return <div className={cn("grid min-w-0 gap-2", asksPerson && "sm:grid-cols-2")}>
    <Field label={label} labelHidden={labelHidden}>
      <Combobox.Root items={items} filter={null} value={chosen} disabled={disabled} itemToStringLabel={(item: Item) => item.name} isItemEqualToValue={sameItem} autoHighlight
        onInputValueChange={(text, { reason }) => setTyped(reason === "input-change" ? text : "")}
        onValueChange={(item: Item | null) => {
          onChange(!item ? null : item.businessId ? { businessId: item.businessId, name: item.name, person: withPerson ? personFor(item, typed) : undefined } : { name: item.name });
          setTyped("");
        }}>
        <div className="relative">
          <NameInput className="pe-9" maxLength={CUSTOMERS_LIMIT.name} placeholder={copy.search} autoFocus={autoFocus} autoComplete="off" />
          <Combobox.Trigger aria-label={copy.open} className="absolute inset-y-0 end-0 grid w-9 place-items-center rounded-e-lg text-muted-foreground"><ChevronDown aria-hidden className="size-4" /></Combobox.Trigger>
        </div>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} collisionPadding={8} className="isolate z-50 outline-none">
            <Combobox.Popup className="floating max-h-[min(18rem,var(--available-height))] w-[var(--anchor-width)] max-w-[var(--available-width)] overflow-y-auto overscroll-contain rounded-xl p-1 outline-none">
              <Combobox.Empty><p className="px-2 py-2 text-control text-muted-foreground empty:hidden">{copy.noMatch}</p></Combobox.Empty>
              <Combobox.List>{(item: Item) => <Combobox.Item key={item.id} value={item} disabled={item.kind === "loading"}
                className="relative flex min-h-control cursor-default items-center gap-2 rounded-md px-2 py-1 text-control outline-none select-none data-[highlighted]:bg-muted forced-colors:data-[highlighted]:outline forced-colors:data-[highlighted]:outline-2">
                {item.kind === "loading" ? <span className="flex items-center gap-2 text-muted-foreground"><Spinner aria-hidden />{t("syncing")}</span> : <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 [overflow-wrap:anywhere]">{item.kind === "new" && <Plus aria-hidden className="size-4 shrink-0" />}{item.kind === "new" ? copy.add(item.name) : item.name}</span>
                  {(item.people.length > 0 || item.kind === "elsewhere") && <span className="block truncate text-xs text-muted-foreground">
                    {item.kind === "elsewhere" ? copy.elsewhere : item.people.map(person => person.name).join(", ")}</span>}
                </span>}
                <Combobox.ItemIndicator><Check aria-hidden className="size-4" /></Combobox.ItemIndicator>
              </Combobox.Item>}</Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </Field>
    {asksPerson && value?.businessId && <Field label={copy.person} labelHidden={labelHidden}>
      <Select value={value.person?.personId ?? ""} disabled={disabled} onChange={event => onChange({ ...value, person: [...people, ...(former ? [former] : [])].find(person => person.personId === event.target.value) })}>
        <option value="">{copy.everyone}</option>
        {former && <option value={former.personId}>{former.name}</option>}
        {people.map(person => <option key={person.personId} value={person.personId}>{person.name}</option>)}
      </Select>
    </Field>}
  </div>;
}
