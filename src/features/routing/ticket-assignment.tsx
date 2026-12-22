import { UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { TicketRoutingClassification } from "../../../shared/ticket-routing";
import { type RoutingSettings, useRoutingActions, useRoutingAssignment, useRoutingSettings } from "./adapters/convex";
import { useRoutingCopy } from "./routing-copy";
import { RoutingClassificationFields } from "./ticket-routing-fields";

type Assignment = NonNullable<ReturnType<typeof useRoutingAssignment>>;
type AssignmentDraft = {
  version: number; area: string; assignee: string; held: boolean;
  classification: TicketRoutingClassification;
};

/** The editor that the assignment control opens, what needs a look, and an archived Ticket's assignment. */
export function TicketAssignment({ ticket, id, open }: { ticket: Ticket; id: string; open: boolean }) {
  const settings = useRoutingSettings(ticket.projectId);
  const assignment = useRoutingAssignment(ticket._id);
  if (!settings || !assignment) return null;
  if (ticket.lifecycle === "active" && !open) return assignment.needsReview ? <ReviewNotice /> : null;
  return <AssignmentEditor id={id} ticket={ticket} assignment={assignment} settings={settings} />;
}

function ReviewNotice() {
  return <Notice role="status">{useRoutingCopy().copy.needsReview}</Notice>;
}

/** Area and assignee as text, for the facts under the title and the line on an archived Ticket. */
function assignmentSummary(assignment: Assignment, settings: RoutingSettings, { copy, language }: ReturnType<typeof useRoutingCopy>) {
  const { value, assigneeName } = assignment;
  const assignee = assigneeName ?? (value?.assignee ? copy.unknown : copy.unassigned);
  return {
    area: settings.policy.areas.find(item => item.code === value?.area)?.[language],
    assignee: value?.held ? `${assignee} · ${copy.held}` : assignee,
  };
}

/** Who has the Ticket, as the control that changes it. */
export function TicketAssignmentButton({ ticket, open, controls, onToggle }: { ticket: Ticket; open: boolean; controls: string; onToggle: () => void }) {
  const settings = useRoutingSettings(ticket.projectId);
  const assignment = useRoutingAssignment(ticket._id);
  const routing = useRoutingCopy();
  if (!settings || !assignment) return null;
  const { area, assignee } = assignmentSummary(assignment, settings, routing);
  const text = [assignee, area].filter(Boolean).join(" · ");
  return <Button type="button" size="sm" variant="ghost" className={cn("min-w-0 whitespace-normal px-1.5 text-start", !assignment.value?.assignee && "text-muted-foreground")} aria-label={`${routing.copy.editAssignment} · ${text}`}
    hint={routing.copy.editAssignment} aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
    <UserRound aria-hidden className="text-muted-foreground" /><span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
  </Button>;
}

function AssignmentEditor({ id, ticket, assignment, settings }: {
  id: string; ticket: Ticket; assignment: Assignment; settings: RoutingSettings;
}) {
  const { t, formatDate } = useI18n();
  const routing = useRoutingCopy();
  const { copy, language } = routing;
  const actions = useRoutingActions();
  const current: AssignmentDraft = {
    version: assignment.version, area: assignment.value?.area ?? "", assignee: assignment.value?.assignee ?? "",
    held: assignment.value?.held ?? false, classification: assignment.classification ?? { restricted: false },
  };
  const [draft, setDraft] = useState(current);
  const editor = draft.version === assignment.version ? draft : current;
  const { area, assignee, held, classification } = editor;
  const update = (values: Partial<typeof draft>) => setDraft({ ...editor, ...values });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const availableArea = settings.policy.areas.find(item => item.code === area && item.active);
  const roster = availableArea && [...availableArea.primary, ...availableArea.fallback];
  const summary = assignmentSummary(assignment, settings, routing);
  const eligible = settings.people.filter(person => person.available && (!area || roster?.includes(person.staffId)));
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
      await actions.assign({ ...args, area: area || undefined, assignee: assignee || undefined, held });
      return copy.saved;
    });
  }

  const active = ticket.lifecycle === "active";
  return <Surface as="section" id={id} aria-label={copy.assignment} className="space-y-2">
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
              disabled={busy} onChange={value => update({ classification: value })} />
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
      <ul className="divide-y divide-border/60 text-control text-muted-foreground">
        {assignment.events.map(event => <li key={event.id} className="py-2">
          <span className="font-medium text-foreground">{event.assignee ?? copy.unassigned}</span>
          {event.area && ` · ${settings.policy.areas.find(item => item.code === event.area)?.[language] ?? event.area}`}
          {event.held && ` · ${copy.held}`}
          <div>{[event.reviewer, formatDate(event.date)].filter(Boolean).join(" · ")}</div>
        </li>)}
      </ul>
    </Disclosure>}
  </Surface>;
}
