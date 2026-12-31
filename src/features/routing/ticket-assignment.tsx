import { SlidersHorizontal, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Disclosure } from "@/components/ui/disclosure";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { HintTrigger } from "@/components/ui/hint";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { Section } from "@/components/ui/section";
import { localizeError, useI18n, type Language } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import type { Ticket } from "@/lib/types";
import { useUndoableChange } from "@/features/tickets/last-change-line";
import { useMinute } from "@/lib/use-minute";
import { cn } from "@/lib/utils";
import { takesTickets, type TicketRoutingClassification } from "../../../shared/ticket-routing";
import { type RoutingSettings, useRoutingActions, useRoutingAssignment, useRoutingSettings } from "./adapters/convex";
import { useRoutingCopy, type RoutingCopy } from "./routing-copy";
import { RoutingClassificationFields } from "./ticket-routing-fields";

type Assignment = NonNullable<ReturnType<typeof useRoutingAssignment>>;
type AssignmentDraft = { area: string; assignee: string; held: boolean };

/** The editor that the assignment control opens, what needs a look, and an archived Ticket's assignment. */
export function TicketAssignment({ ticket, open }: { ticket: Ticket; open: boolean }) {
  const settings = useRoutingSettings(ticket.projectId);
  const assignment = useRoutingAssignment(ticket._id);
  // Kept once opened, so closing it does not lose a choice that is not saved yet.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  if (!settings || !assignment) return null;
  const { value, events, needsReview } = assignment;
  // Nobody had an archived Ticket: then there is nothing to say about it.
  const shown = open || (ticket.lifecycle !== "active" && Boolean(value?.assignee || value?.area || value?.held || events.length || needsReview));
  return <>
    {!shown && needsReview && <ReviewNotice />}
    {(shown || opened) && <div hidden={!shown}><AssignmentEditor ticket={ticket} assignment={assignment} settings={settings} /></div>}
  </>;
}

function ReviewNotice() {
  return <Notice role="status">{useRoutingCopy().needsReview}</Notice>;
}

/** Area and assignee as text, for the facts under the title and the line on an archived Ticket. */
function assignmentSummary(assignment: Assignment, settings: RoutingSettings, copy: RoutingCopy, language: Language) {
  const { value, assigneeName } = assignment;
  const assignee = assigneeName ?? (value?.assignee ? copy.unknown : copy.unassigned);
  return {
    area: settings.policy.areas.find(item => item.code === value?.area)?.[language],
    assignee: value?.held ? `${assignee} · ${copy.held}` : assignee,
  };
}

/** Who the Ticket can go to: available people, within the area's roster when it has one, and yourself first. */
export function eligibleFor(settings: Pick<RoutingSettings, "people" | "staffId"> & { policy: Pick<RoutingSettings["policy"], "areas"> }, area: string | undefined, now: number) {
  const active = settings.policy.areas.find(item => item.code === area && item.active);
  const roster = active && [...active.primary, ...active.fallback];
  // Nothing is written when somebody is back, so an open page finds out from the time.
  const available = (person: RoutingSettings["people"][number]) => person.available
    || person.active && takesTickets({ available: person.acceptsAssignments, awayUntil: person.awayUntil }, now);
  return settings.people.filter(person => available(person) && (!area || roster?.includes(person.staffId)))
    .sort((a, b) => Number(b.staffId === settings.staffId) - Number(a.staffId === settings.staffId));
}

/** Who has the Ticket. One choice from its menu hands it over; area and hold are in the editor behind the last item. */
export function TicketAssignmentButton({ ticket, open, onToggle }: { ticket: Ticket; open: boolean; onToggle: () => void }) {
  const { t, language } = useI18n();
  const settings = useRoutingSettings(ticket.projectId);
  const assignment = useRoutingAssignment(ticket._id);
  const routing = useRoutingCopy();
  const { assign, undoAssign } = useRoutingActions();
  const change = useUndoableChange(ticket);
  const now = useMinute();
  const [busy, setBusy] = useState(false);
  if (!settings || !assignment) return null;
  const { area, assignee } = assignmentSummary(assignment, settings, routing, language);
  const text = [assignee, area].filter(Boolean).join(" · ");
  const current = assignment.value?.assignee ?? "";
  const people = eligibleFor(settings, assignment.value?.area, now);

  async function choose(next: string) {
    if (busy || !assignment || next === current) return;
    const value = { area: assignment.value?.area, assignee: next || undefined, held: assignment.value?.held ?? false };
    setBusy(true);
    try { await change("assignment", () => assign({ ticketId: ticket._id, expectedVersion: assignment.version, ...value }), ({ eventId }) => undoAssign({ eventId })); }
    catch (error) { toast.error(localizeError(error, t)); }
    setBusy(false);
  }

  return <DropdownMenu onOpenChange={(next, details) => {
    // While the editor is open this control closes it.
    if (!next || (!open && !busy)) return;
    details.cancel();
    if (open) onToggle();
  }}>
    <HintTrigger hint={routing.assignee} render={<DropdownMenuTrigger aria-label={`${routing.assignee} · ${text}`}
      render={<Button type="button" size="sm" variant="ghost" wrap className={cn("min-w-0 px-1.5", !current && "text-muted-foreground")} aria-busy={busy || undefined} />}>
      <UserRound aria-hidden className="text-muted-foreground" /><span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </DropdownMenuTrigger>} />
    <DropdownMenuContent align="start" className="w-60">
      <DropdownMenuRadioGroup value={current} onValueChange={value => { void choose(String(value)); }}>
        <DropdownMenuLabel>{routing.assignee}</DropdownMenuLabel>
        {current && !people.some(person => person.staffId === current) && <DropdownMenuRadioItem value={current} disabled>{assignment.assigneeName ?? routing.unknown}</DropdownMenuRadioItem>}
        {people.map(person => <DropdownMenuRadioItem key={person.staffId} value={person.staffId} closeOnClick>
          <span className="min-w-0 truncate">{person.name}</span>{person.staffId === settings.staffId && <span className="shrink-0 font-normal text-muted-foreground">({routing.you})</span>}
        </DropdownMenuRadioItem>)}
        <DropdownMenuRadioItem value="" closeOnClick className="text-muted-foreground">{routing.unassigned}</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onToggle}><SlidersHorizontal aria-hidden />{routing.editAssignment}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

/**
 * Unsaved edits to one live value. They last until that value itself changes, so
 * saving another part of the Ticket keeps them and somebody else's change shows.
 */
function useLiveDraft<Value extends object>(live: Value) {
  const base = JSON.stringify(live);
  const [draft, setDraft] = useState({ base, value: live });
  if (draft.base !== base) setDraft({ base, value: live });
  return [draft.value, (edits: Partial<Value>) => setDraft({ base, value: { ...draft.value, ...edits } })] as const;
}

function AssignmentEditor({ ticket, assignment, settings }: {
  ticket: Ticket; assignment: Assignment; settings: RoutingSettings;
}) {
  const { t, language, formatDate } = useI18n();
  const copy = useRoutingCopy();
  const actions = useRoutingActions();
  const change = useUndoableChange(ticket);
  const current: AssignmentDraft = {
    area: assignment.value?.area ?? "", assignee: assignment.value?.assignee ?? "", held: assignment.value?.held ?? false,
  };
  const [{ area, assignee, held }, update] = useLiveDraft(current);
  const [classification, setClassification] = useLiveDraft<TicketRoutingClassification>(assignment.classification ?? { restricted: false });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const summary = assignmentSummary(assignment, settings, copy, language);
  const eligible = eligibleFor(settings, area, useMinute());
  const args = { ticketId: ticket._id, expectedVersion: assignment.version };

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError("");
    setMessage("");
    try { setMessage(await work()); }
    catch (err) { setError(localizeError(err, t)); }
    setBusy(false);
  }
  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await change("assignment", () => actions.assign({ ...args, area: area || undefined, assignee: assignee || undefined, held }), ({ eventId }) => actions.undoAssign({ eventId }));
      return copy.saved;
    });
  }

  const active = ticket.lifecycle === "active";
  return <Section as="section" aria-label={copy.assignment} className="space-y-2">
    {/* An active Ticket shows its area and assignee on the control that opened this. */}
    {!active && <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold">{copy.assignment}</h3>
      <p className="text-sm text-muted-foreground">
        {[summary.assignee, summary.area].filter(Boolean).join(" · ")}
      </p>
    </div>}
    {assignment.needsReview && <ReviewNotice />}
    {active && <>
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={save}>
        <Field label={copy.area}>
          <Select value={area} disabled={busy} onChange={event => update({ area: event.target.value, assignee: "" })}>
            <option value="">{copy.noArea}</option>
            {settings.policy.areas.filter(item => item.active || item.code === area).map(item =>
              <option key={item.code} value={item.code} disabled={!item.active}>{item[language]}</option>)}
            {area && !settings.policy.areas.some(item => item.code === area) && <option value={area} disabled>{area}</option>}
          </Select>
        </Field>
        <Field label={copy.assignee}>
          <Select value={assignee} disabled={busy} onChange={event => update({ assignee: event.target.value })}>
            <option value="">{copy.unassigned}</option>
            {eligible.map(person => <option key={person.staffId} value={person.staffId}>{person.name}</option>)}
            {assignee && !eligible.some(person => person.staffId === assignee) &&
              <option value={assignee} disabled>{assignment.assigneeName ?? assignee}</option>}
          </Select>
        </Field>
        <Choice checked={held} disabled={busy} onChange={event => update({ held: event.target.checked })}>{copy.hold}</Choice>
        <Button variant="outline" disabled={busy || (area === (assignment.value?.area ?? "") && assignee === (assignment.value?.assignee ?? "")
          && held === (assignment.value?.held ?? false))}>{copy.saveAssignment}</Button>
      </form>
      <Disclosure title={copy.reviewClassification}>
          <form className="space-y-2" onSubmit={event => {
            event.preventDefault();
            void run(async () => {
              const result = await actions.classify({ ...args, value: {
                product: classification.product, symptom: classification.symptom, restricted: classification.restricted,
              } });
              return result.status === "pending" ? copy.suggestionSaved : copy.saved;
            });
          }}>
            <RoutingClassificationFields products={settings.policy.products} symptoms={settings.policy.symptoms} value={classification}
              disabled={busy} onChange={setClassification} />
            {assignment.classification && !assignment.classification.reviewed && <p className="text-sm text-muted-foreground">{copy.pendingReview}</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy}>{copy.saveClassification}</Button>
              {assignment.classification?.reviewed && <Button type="button" variant="ghost" disabled={busy} onClick={() => {
                void run(async () => {
                  const result = await actions.checkRule({ ...args, requestId: crypto.randomUUID() });
                  return result.status === "manual" ? copy.manual : result.status === "pending" ? copy.suggestionSaved : copy.stale;
                });
              }}>{copy.checkRule}</Button>}
            </div>
          </form>
      </Disclosure>
    </>}
    {message && <Notice tone="info">{message}</Notice>}
    {error && <Notice>{error}</Notice>}
    {assignment.events.length > 0 && <Disclosure title={copy.history}>
      <ul className="divide-y text-control text-muted-foreground">
        {assignment.events.map(event => <li key={event.id} className="py-2">
          <span className="font-medium text-foreground">{event.assignee ?? copy.unassigned}</span>
          {event.area && ` · ${settings.policy.areas.find(item => item.code === event.area)?.[language] ?? event.area}`}
          {event.held && ` · ${copy.held}`}
          <div>{[event.reviewer, event.keyName && `${ticketHistoryCopy[language].key} ${event.keyName}`, formatDate(event.date)].filter(Boolean).join(" · ")}</div>
        </li>)}
      </ul>
    </Disclosure>}
  </Section>;
}
