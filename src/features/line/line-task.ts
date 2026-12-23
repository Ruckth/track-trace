import { useState } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import type { LineChat } from "./adapters/convex";

export const lineErrors: Record<string, string> = {
  LINE_WEBHOOK_HTTPS_REQUIRED: "LINE requires an HTTPS webhook URL.",
  LINE_API_RATE_LIMITED: "LINE is rate-limiting requests. Try again later.",
  COULD_NOT_CONNECT: "LINE could not connect to the webhook.",
  REQUEST_TIMEOUT: "LINE timed out while testing the webhook.",
  ERROR_STATUS_CODE: "The webhook returned an unsuccessful HTTP status.",
  UNCLASSIFIED: "LINE could not verify the webhook.",
  LINE_WEBHOOK_TEST_FAILED: "LINE could not verify the webhook.",
  LINE_ENDPOINT_NOT_SET: "LINE could not confirm the webhook URL was saved. Try again.",
  LINE_WEBHOOK_REQUEST_FAILED: "LINE could not complete webhook setup.",
  LINE_SECRETS_KEY_INVALID: "Configure LINE_SECRETS_KEY on the backend before connecting a bot.",
  LINE_CHANNEL_ALREADY_CONNECTED: "This LINE channel is already connected.",
  LINE_TOKEN_BOT_MISMATCH: "The access token belongs to a different bot.",
  LINE_CHAT_ENROLLMENT_CHANGED: "This chat rejoined since you opened it. Check its latest state and try again.",
  LINE_CHAT_STATE_CHANGED: "The chat is no longer in the expected state. Check its status in LINE and try again.",
  LINE_OWNER_NOT_PROJECT_MEMBER: "The selected customer must belong to this Project.",
  LINE_API_REQUEST_FAILED: "LINE could not complete that request. Check the bot credentials and try again.",
  LINE_BOT_FIELDS_INVALID: "Check the bot name and credentials.",
  LINE_AI_CONNECTION_REQUIRED: "Test and save the Project AI connection before enabling this chat.",
};

/** The chat as staff saw it. One that left and joined again since is not it. */
export const chatTarget = (chat: LineChat) => ({ chatId: chat._id, joinedAt: chat.joinedAt });
/** Everything saved with a chat, for a change to only some of it. */
export const chatSettings = ({ ownerCustomerId, displayNameOverride, notify, allowCreate }: LineChat) =>
  ({ ownerCustomerId, displayNameOverride, notify, allowCreate });

/** Runs one LINE change at a time and says what went wrong. */
export function useTask(onError?: (code: string | undefined) => void) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); }
    catch (error) {
      const code = error instanceof ConvexError ? error.data?.code : undefined;
      onError?.(code);
      toast.error(lineErrors[code] ?? "The LINE operation could not be completed.");
    } finally { setBusy(false); }
  };
  return { busy, run };
}
