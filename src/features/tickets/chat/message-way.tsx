import { Clock, TriangleAlert, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useOffline } from "../adapters/connection";
import { useChatCopy } from "./chat-copy";
import type { Outgoing } from "./outbox";
import { useFailure } from "./use-outbox";

/** True once `on` has held for some time, so nothing flashes up. */
function useLasting(on: boolean, ms: number) {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => { clearTimeout(timer); setLasting(false); };
  }, [on, ms]);
  return on && lasting;
}

/** Under a message that has not arrived: what it waits for, or what to do. */
export function MessageWay({ failed, onRetry, onDiscard }: { failed?: Outgoing; onRetry?: (requestId: string) => void; onDiscard?: (requestId: string) => void }) {
  const copy = useChatCopy(), failure = useFailure();
  const offline = useOffline();
  const slow = useLasting(!failed, 700);
  if (failed) {
    const { requestId } = failed.args;
    return <div role="alert" className="flex max-w-full flex-wrap items-center justify-end gap-x-1 ps-6 text-xs">
      <span className="inline-flex items-center gap-1 font-semibold text-destructive"><TriangleAlert aria-hidden className="size-3.5" />{copy.notSent}</span>
      <Button type="button" size="sm" variant="ghost" className="px-2" disabled={!onRetry} onClick={() => onRetry?.(requestId)}>{copy.tryAgain}</Button>
      <Button type="button" size="sm" variant="ghost" className="px-2 text-muted-foreground" onClick={() => onDiscard?.(requestId)}>{copy.remove}</Button>
      <span className="basis-full text-end text-muted-foreground">{failure(failed.error)}</span>
    </div>;
  }
  return slow && <p data-slot="message-way" className="flex items-center gap-1 px-0.5 text-xs leading-5 text-muted-foreground">{offline ? <><Clock aria-hidden className="size-3.5" />{copy.waitingForConnection}</> : copy.sending}</p>;
}

/** Above the reply box, so nobody waits before writing. */
export function ConnectionLine() {
  const copy = useChatCopy();
  const offline = useLasting(useOffline(), 3000);
  return <p role="status" className={offline ? "flex items-center gap-2 pt-2 text-xs text-muted-foreground" : "sr-only"}>
    {offline && <><WifiOff aria-hidden className="size-4 shrink-0" />{copy.noConnection}</>}
  </p>;
}
