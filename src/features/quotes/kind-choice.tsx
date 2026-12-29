import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { aboutOf, changeAbout, onAbout } from "@/features/customers/ticket-about";
import { useCopy } from "@/lib/i18n";
import { TICKET_KINDS, type TicketKind } from "../../../shared/request";
import { kindCopy } from "./kind-copy";

/** What the draft is about. The first choice stands until the other is tapped. */
export function useDraftKind(draft: object): TicketKind {
  return useSyncExternalStore(onAbout, () => aboutOf(draft).kind) ?? "problem";
}

export function KindChoice({ draft, disabled }: { draft: object; disabled: boolean }) {
  const copy = useCopy(kindCopy), kind = useDraftKind(draft);
  return <div role="group" aria-label={copy.label} className="flex flex-wrap gap-1.5">
    {TICKET_KINDS.map(value => <Button key={value} type="button" size="sm" variant="outline" disabled={disabled} aria-pressed={kind === value}
      className="aria-pressed:font-semibold aria-pressed:ring-2 aria-pressed:ring-primary" onClick={() => changeAbout(draft, { kind: value })}>{copy[value]}</Button>)}
  </div>;
}
