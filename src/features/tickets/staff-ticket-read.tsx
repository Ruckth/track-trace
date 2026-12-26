import { useEffect } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { useStaffMarkTicketRead } from "./adapters/inbox";

/** Opening a staff Ticket reads its customer replies. */
export function StaffTicketRead({ id }: { id: Id<"tickets"> }) {
  const markTicketRead = useStaffMarkTicketRead();
  // Nothing to report: an unread item simply stays unread.
  useEffect(() => { markTicketRead({ ticketId: id }).catch(() => undefined); }, [id, markTicketRead]);
  return null;
}
