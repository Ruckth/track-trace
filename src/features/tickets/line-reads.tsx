import { MessageCircle } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Notice } from "@/components/ui/notice";
import { useStaffCopy } from "@/lib/staff-copy";
import { useTicketLineChat } from "./adapters/line";

/** Under the reply box: which LINE chat reads along, and whether the last message got there. */
export function LineReads({ ticketId }: { ticketId: Id<"tickets"> }) {
  const copy = useStaffCopy();
  const line = useTicketLineChat(ticketId);
  if (!line) return null;
  return <div className="space-y-1.5 pt-1.5">
    <p className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
      <MessageCircle aria-hidden className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{(line.statusOnly ? copy.lineStatusOnly : copy.lineReads)(line.chat)}</span>
    </p>
    {line.missed && <Notice tone="warning">{line.missed === "limit" ? copy.lineLimit : copy.lineMissed}</Notice>}
  </div>;
}
