import { useState } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { useCustomersCopy } from "@/features/customers/customers-copy";
import type { LineChat } from "./adapters/convex";
import { useLineCopy } from "./line-copy";

/** The chat as staff saw it. One that left and joined again since is not it. */
export const chatTarget = (chat: LineChat) => ({ chatId: chat._id, joinedAt: chat.joinedAt });
/** Whose chat it is, as it is saved. A person who has no customer yet is named alone, and one who has moved to another customer no more. */
export const chatCustomer = ({ businessId, ownerCustomerId, personMoved }: LineChat) => businessId ? { customer: { businessId, ...(personMoved ? {} : { personId: ownerCustomerId }) } } : { ownerCustomerId };
/** Everything else saved with a chat, for a change to only some of it. */
export const chatSettings = ({ displayNameOverride, notify, allowCreate }: LineChat) => ({ displayNameOverride, notify, allowCreate });

/** Runs one LINE change at a time and says what went wrong. */
export function useTask(onError?: (code: string | undefined) => void) {
  const copy = useLineCopy(), customers = useCustomersCopy();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); }
    catch (error) {
      const code = error instanceof ConvexError ? error.data?.code : undefined;
      onError?.(code);
      toast.error(copy.errors[code] ?? customers.errors[code] ?? copy.failed);
    } finally { setBusy(false); }
  };
  return { busy, run };
}
