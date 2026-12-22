import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useShopCopy } from "./shop-copy";
import { failureText, newRequestId, requestBook, type StoreFailure } from "./store-view";

/** One book for the page, so pending request IDs outlive the tabs and dialogs that made them. */
const pending = requestBook(() => window.sessionStorage, newRequestId);

/**
 * Runs a confirmed purchase or swap. Its request ID comes from the shared book when Confirm is
 * pressed, so every retry of the same intent reuses it and a lost answer can never charge twice.
 */
export function useConfirmRequest(staffId: string, onFailure: (failure: StoreFailure) => void) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StoreFailure | null>(null);
  const run = async <T,>(intent: string, version: number, send: (request: { requestId: string; version: number }) => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setFailure(null);
    const answer = await pending.send({ staffId, intent }, version, send);
    setBusy(false);
    if (answer.ok) return answer.value;
    setFailure(answer.failure);
    onFailure(answer.failure);
    return undefined;
  };
  return { busy, failure, run, hasPending: (intent: string) => pending.has({ staffId, intent }), clear: () => setFailure(null) };
}

/** What went wrong, and a Reload button when the store or the rate changed on the server. */
export function FailureNote({ failure }: { failure: StoreFailure | null }) {
  const { copy } = useShopCopy();
  if (!failure) return null;
  return <div role="alert" className="mt-3 flex flex-col items-start gap-2 text-sm text-destructive">
    <p>{failureText(copy, failure)}</p>
    {failure.reload && <Button type="button" variant="outline" onClick={() => window.location.reload()}>{copy.reload}</Button>}
  </div>;
}
