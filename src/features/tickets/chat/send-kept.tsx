import { useEffect, useEffectEvent } from "react";
import type { Outgoing } from "./outbox";
import { useMissedFailure, useOutbox } from "./use-outbox";

/** Goes on with the messages that were on their way before a reload. */
export function SendKept() {
  const outbox = useOutbox();
  const missed = useEffectEvent(useMissedFailure(outbox));
  useEffect(() => {
    let mounted = true;
    const follow = async (entry: Outgoing) => { if (!await outbox.arrival(entry.args.requestId) && mounted) missed(entry); };
    for (const entry of outbox.getSnapshot()) if (entry.state !== "failed") void follow(entry);
    return () => { mounted = false; };
  }, [outbox]);
  return null;
}
