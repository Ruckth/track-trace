import { Component, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { useCopy } from "@/lib/i18n";
import { useTicketClosing } from "./adapters/closing";
import { closingCopy } from "./closing-copy";

type Props = {
  ticketId: Id<"tickets">;
  /** Staff read their own words over the lines. */
  labels?: Omit<typeof closingCopy.en, "closingVersion">;
  /** For a row of a list: what changed, and what there is to do. */
  brief?: boolean;
  /** For an issue that came back: the lines of the time before, under this heading. */
  last?: string;
};

/** A backend that is one release behind has no lines to give, and the Ticket stays readable. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

/** What was wrong, what was changed, and what the customer does now. */
export function ClosingLines(props: Props) {
  return <Quiet key={props.ticketId}><Lines {...props} /></Quiet>;
}

function Lines({ ticketId, labels, brief, last }: Props) {
  const lines = useTicketClosing(ticketId, !!last), own = useCopy(closingCopy);
  const words = labels ?? own;
  if (!lines) return null;
  // Nothing was fixed, so the reason stands alone, under no heading about a fix.
  if ("declined" in lines && lines.declined) return <p data-closing className="min-w-0 text-control text-muted-foreground [overflow-wrap:anywhere] sm:col-start-1">{lines.changed}</p>;
  const version = "version" in lines && lines.version ? own.closingVersion(lines.version) : undefined;
  if (brief) return <span data-closing className="block min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere] sm:col-start-1">
    <span className="line-clamp-1">{lines.changed || version}</span>
    {lines.todo && <span className="line-clamp-2 text-foreground">{words.closingTodo}: {lines.todo}</span>}
  </span>;
  const shown = [[words.closingProblem, lines.problem], [words.closingChanged, lines.changed], [words.closingTodo, lines.todo]] as const;
  return <div role="group" aria-label={last ?? words.closingWhat} data-closing>
    {last && <p className="mb-0.5 text-xs font-medium">{last}</p>}
    <dl className="space-y-1 border-s-2 border-tone-emerald ps-2.5 text-control [overflow-wrap:anywhere]">
      {shown.map(([label, text]) => text && <div key={label}>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd>{text}</dd>
      </div>)}
    </dl>
    {version && <p className="mt-1 text-xs text-muted-foreground">{version}</p>}
  </div>;
}
