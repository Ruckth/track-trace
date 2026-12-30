import { toast } from "sonner";
import { useSameActions } from "./adapters/convex";
import { useSameCopy } from "./same-copy";

/** Puts Tickets into a shared problem, and offers to take back out what was added. */
export function useJoinSame() {
  const copy = useSameCopy();
  const { join, leave } = useSameActions();
  return async (args: Parameters<typeof join>[0]) => {
    const done = await join(args);
    if (done.added.length) toast.success(copy.put, { action: { label: copy.undo, onClick: () => { void leave({ ticketIds: done.added }).catch(failure => toast.error(copy.say(failure))); } } });
    return done;
  };
}
