import { ChevronRight } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { useCustomerTickets } from "../adapter";
import { nextTurn } from "../next-turn";
import { useChatCopy } from "./chat-copy";

/** After an answer, one step to the next issue that waits for this customer. */
export function NextIssue({ projectId, ticketId, onOpen }: { projectId: Id<"projects">; ticketId: Id<"tickets">; onOpen: (ticketId: Id<"tickets">, askId?: string) => void }) {
  const copy = useChatCopy();
  const next = nextTurn(useCustomerTickets(projectId, "waiting").results, ticketId);
  if (!next) return null;
  return <div data-slot="next-issue" className="flex justify-end pt-1.5">
    <Button type="button" variant="ghost" className="min-w-0 max-w-full px-2 text-primary" onClick={() => onOpen(next.ticketId, next.askId)}>
      <span className="truncate">{copy.next(next.title)}</span><ChevronRight aria-hidden />
    </Button>
  </div>;
}
