import type { Id } from "@convex/_generated/dataModel";
import { Loading } from "@/components/ui/loading";
import { useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { useStepCopy, type StepCopy } from "@/lib/step-copy";
import { useMinute } from "@/lib/use-minute";
import { useStepHistory, type StepEvent } from "./adapters/steps";

function describe(event: StepEvent, s: StepCopy, name: (stored: string) => string) {
  // A stored label is "Receipt, Test"; only the step has a translation.
  const cut = event.label?.lastIndexOf(", ") ?? -1;
  const label = event.label && cut > 0 && event.to ? `${event.label.slice(0, cut)}, ${name(event.label.slice(cut + 2))}` : event.label ?? "";
  if (event.action === "planned") return event.label ? s.plannedOne(event.label) : s.planned(event.changed);
  if (event.action === "approved") return s.approved;
  if (event.action === "checked") return s.checked(label);
  if (event.action === "sent_back") return s.sentBack(label);
  if (event.action === "asked") return s.asked(label);
  if (event.action === "answered") return s.answered(label);
  if (event.action === "undone") return s.tookBack(label);
  if (event.to && label) return s.set(label, s.state[event.to]);
  if (event.action === "edited") return event.removed ? s.removedPart(label) : s.addedPart(label);
  return s.updated(event.changed);
}

/** The newest changes, one line each. */
export function StepHistory({ id }: { id: Id<"tickets"> }) {
  const { s, name } = useStepCopy();
  const { language } = useI18n();
  const now = useMinute();
  const events = useStepHistory(id);
  if (!events) return <Loading />;
  if (!events.length) return <p className="text-control text-muted-foreground">{s.noHistory}</p>;
  return <ol className="grid gap-1.5 text-control">{events.map(event => <li key={event._id} className="flex flex-wrap items-baseline gap-x-1.5">
    <span className="font-medium">{event.agent ? s.agent : event.by ?? s.staff}</span>
    <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{describe(event, s, name)}{event.text && ` “${event.text}”`}</span>
    <time className="ms-auto whitespace-nowrap text-xs text-muted-foreground" dateTime={new Date(event.createdAt).toISOString()}>{formatRelativeTime(event.createdAt, now, language)}</time>
  </li>)}</ol>;
}
