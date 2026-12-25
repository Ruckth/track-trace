import { useState } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import type { LineChat } from "./adapters/convex";
import { useLineCopy } from "./line-copy";

/** The chat as staff saw it. One that left and joined again since is not it. */
export const chatTarget = (chat: LineChat) => ({ chatId: chat._id, joinedAt: chat.joinedAt });
/** Everything saved with a chat, for a change to only some of it. */
export const chatSettings = ({ ownerCustomerId, displayNameOverride, notify, allowCreate }: LineChat) =>
  ({ ownerCustomerId, displayNameOverride, notify, allowCreate });

/** Runs one LINE change at a time and says what went wrong. */
export function useTask(onError?: (code: string | undefined) => void) {
  const copy = useLineCopy();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); }
    catch (error) {
      const code = error instanceof ConvexError ? error.data?.code : undefined;
      onError?.(code);
      toast.error(copy.errors[code] ?? copy.failed);
    } finally { setBusy(false); }
  };
  return { busy, run };
}
