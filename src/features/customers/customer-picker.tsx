import { useEffect, useEffectEvent, useRef, useState, type ComponentProps, type RefObject } from "react";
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
import { useCustomersElsewhere, useCustomersFound, type CustomerRow } from "./adapters/customers";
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
function NameInput({ input, onLeave, ...props }: ComponentProps<typeof Input> & { input: RefObject<HTMLInputElement | null>; /** The field is left with the keyboard. */ onLeave: () => void }) {
  const { id } = useFieldControl<{ id?: string }>({});
  return <Combobox.Input ref={input} id={id} render={<Input {...props} />} onKeyDown={event => {
    if (event.key === "Tab") onLeave();
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // The Combobox lets Enter send the form while no name is marked, so quick typing would save the Ticket without its customer.
    event.preventDefault();
    if (!event.currentTarget.getAttribute("aria-activedescendant")) event.preventBaseUIHandler();
  }} />;
}

/** The list, with the customers that only the server's search found. What it found says who the people are. */
export function withFound(customers: readonly CustomerRow[], found: readonly CustomerRow[]) {
  if (!found.length) return [...customers];
  const ids = new Set(found.map(row => row.businessId));
  return [...customers.filter(row => !ids.has(row.businessId)), ...found];
}

/** The customers for what was typed: by the customer's name, or by the name or username of one of its people. */
export function findCustomers(customers: readonly CustomerRow[], typed: string) {
  const key = businessNameKey(typed), has = (name: string) => businessNameKey(name).includes(key);
  return key ? customers.filter(row => has(row.name) || row.people.some(person => has(person.name) || has(person.username ?? ""))) : [...customers];
}
/** Their only person stands for them, and so does the one whose name was typed. */
export function personFor(row: Pick<CustomerRow, "name" | "people">, typed: string) {
  const key = businessNameKey(typed);
  const named = key && !businessNameKey(row.name).includes(key) ? row.people.filter(person => businessNameKey(person.name).includes(key)) : row.people;
  return named.length === 1 ? named[0] : undefined;
}

/** The customer with exactly this name, or with a person of that name. None while a second customer is called so as well, in one way or the other. */
export function onlyCalled(customers: readonly CustomerRow[], typed: string) {
  const key = businessNameKey(typed), called = ({ name }: { name: string }) => businessNameKey(name) === key;
  const [row, second] = key ? customers.filter(item => called(item) || item.people.some(called)) : [];
  return row && !second && (called(row) || row.people.filter(called).length === 1) ? row : undefined;
}

/**
 * Finds a customer by its name or a person's name, or adds one under the name that was typed. Words that are nobody yet
 * stay in the field, and the form around it is not sent until somebody is chosen for them or they are gone.
 */
export function CustomerPicker({ projectId, customers, value, onChange, onTyping, label, labelHidden, disabled, withPerson = false, mayAdd = true, autoFocus, except }: {
  projectId: Id<"projects">;
  /** Undefined while it loads. The field takes words already, and nobody is offered as new before it is known who is there. */
  customers: CustomerRow[] | undefined;
  value: Picked | null;
  onChange: (value: Picked | null) => void;
  /** The field holds words that are not chosen, or no longer does. What was chosen before is gone with the first letter. */
  onTyping?: (typing: boolean) => void;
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
  const [typed, setTypedWords] = useState("");
  // Why the form was not sent.
  const [held, setHeld] = useState<"choose" | "chosen">();
  const input = useRef<HTMLInputElement>(null);
  function setTyped(words: string) {
    setTypedWords(words);
    setHeld(undefined);
    onTyping?.(words !== "");
  }
  const search = useSettled(typed.trim());
  const elsewhere = useCustomersElsewhere(projectId, mayAdd ? search : "");
  // A chosen customer that the list does not hold is looked up by its name, for its people.
  const unlisted = value?.businessId && customers && !customers.some(row => row.businessId === value.businessId) ? value.name : "";
  const found = useCustomersFound(projectId, search || unlisted);
  const all = withFound(customers ?? [], found ?? []);
  const here = findCustomers(all, typed).filter(row => row.businessId !== except);
  /** A list this long may not have everybody, so nobody is offered as new before the server has looked. */
  const partial = (customers?.length ?? 0) >= CUSTOMERS_LIMIT.list;
  const key = businessNameKey(typed), named = (row: { name: string }) => businessNameKey(row.name) === key;
  const others = key && search ? elsewhere ?? [] : [];
  const offered: Item[] = !customers ? waiting : [
    ...here.map(row => ({ id: row.businessId, businessId: row.businessId, name: row.name, people: row.people, kind: "here" as const })),
    ...others.filter(row => row.businessId !== except).map(row => ({ id: row.businessId, businessId: row.businessId, name: row.name, people: [], kind: "elsewhere" as const })),
    ...(mayAdd && key && !all.some(named) && !others.some(named) && (!partial || found !== undefined && search === typed.trim()) ? [{ id: "new", name: typed.trim(), people: [], kind: "new" as const }] : []),
  ];
  // Not found is not said while the server still looks.
  const items = !offered.length && key && partial && !(found && search === typed.trim()) ? waiting : offered;
  function choose(item: Item) {
    onChange(item.businessId ? { businessId: item.businessId, name: item.name, person: withPerson ? personFor(item, typed) : undefined } : { name: item.name });
    setTyped("");
  }
  /** Whether it is known who else is called so. */
  const settled = search === typed.trim();
  const known = customers !== undefined && (!partial || found !== undefined && settled) && (!mayAdd || elsewhere !== undefined && settled);
  /** Takes the only one of exactly this name, once it is known that nobody else has it. */
  function chooseTyped() {
    const row = onlyCalled(all, typed);
    if (!known || !row || row.businessId === except || mayAdd && elsewhere?.some(named)) return false;
    choose({ id: row.businessId, businessId: row.businessId, name: row.name, people: row.people, kind: "here" });
    return true;
  }
  // Every form that holds this field is stopped here, so none can save an earlier choice, or nobody, for words that are still in it.
  const holdForm = useEffectEvent((event: Event) => {
    if (!typed) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // Even the one that fits is shown before it is saved.
    setHeld(chooseTyped() ? "chosen" : "choose");
    input.current?.focus();
  });
  useEffect(() => {
    const form = input.current?.form;
    form?.addEventListener("submit", holdForm, true);
    return () => form?.removeEventListener("submit", holdForm, true);
  }, []);
  // A press right after typing comes before that is known. The name is taken once it is.
  const takeHeld = useEffectEvent(() => { if (held === "choose" && chooseTyped()) setHeld("chosen"); });
  useEffect(() => { if (known) takeHeld(); }, [known]);
  const chosen: Item | null = value && { id: value.businessId ?? "new", businessId: value.businessId, name: value.name, people: [], kind: value.businessId ? "here" : "new" };
  const people = withPerson && value?.businessId ? all.find(row => row.businessId === value.businessId)?.people ?? [] : [];
  // Somebody who left the Project still stands on the Ticket until another one is chosen.
  const former = value?.person && !people.some(person => person.personId === value.person?.personId) ? value.person : undefined;
  const asksPerson = withPerson && (people.length > 0 || former);
  return <div className={cn("grid min-w-0 gap-2", asksPerson && "sm:grid-cols-2")}>
    <Field label={label} labelHidden={labelHidden} error={held === "choose" && copy.chooseOrClear} hint={held === "chosen" && value && copy.chosenNow(value.name)}>
      <Combobox.Root items={items} filter={null} value={chosen} disabled={disabled} itemToStringLabel={(item: Item) => item.name} isItemEqualToValue={sameItem} autoHighlight
        // The list puts the name of the choice back when it closes. Words that somebody typed are theirs to keep or to clear.
        inputValue={typed || (value?.name ?? "")} onInputValueChange={(text, { reason }) => {
          if (reason === "escape-key") setTyped("");
          if (reason !== "input-change") return;
          setTyped(text.trim() ? text : "");
          if (value) onChange(null);
        }}
        onValueChange={(item: Item | null) => {
          if (item) choose(item);
          else if (value) onChange(null);
        }}>
        <div className="relative">
          <NameInput input={input} onLeave={() => { if (typed) chooseTyped(); }} className="pe-9" maxLength={CUSTOMERS_LIMIT.name} placeholder={copy.search} autoFocus={autoFocus} autoComplete="off" />
          <Combobox.Trigger aria-label={copy.open} className="touch-area absolute inset-y-0 end-0 grid w-9 place-items-center rounded-e-lg text-muted-foreground"><ChevronDown aria-hidden className="size-4" /></Combobox.Trigger>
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
