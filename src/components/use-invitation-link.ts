import { useState } from "react";
import { useMinute } from "@/lib/use-minute";

type InvitationLink = { id: string; url: string; email?: string };

/** The server says which invitations were expired when it was asked. An open page keeps that true as time passes. */
export function withExpiry<T extends { expired: boolean; expiresAt: number }>(invitations: readonly T[], now: number) {
  return invitations.map(invite => invite.expired || invite.expiresAt > now ? invite : { ...invite, expired: true });
}

/** The link just made, for as long as it works: it goes once its invitation is used, revoked or expired. */
export function useInvitationLink(pending: readonly { invitationId: string; expired: boolean; expiresAt: number }[] | undefined) {
  const [link, setLink] = useState<InvitationLink & { listed?: boolean } | null>(null);
  const now = useMinute();
  const listed = pending && withExpiry(pending, now).some(invite => invite.invitationId === link?.id && !invite.expired);
  // The list can be a moment behind the link, so only an invitation it has shown can go missing.
  if (link && listed && !link.listed) setLink({ ...link, listed: true });
  return [link?.listed && listed === false ? null : link, setLink as (link: InvitationLink | null) => void] as const;
}
