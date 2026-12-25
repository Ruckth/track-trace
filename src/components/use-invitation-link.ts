import { useState } from "react";

type InvitationLink = { id: string; url: string; email?: string };

/** The link just made, for as long as it works: it goes once its invitation is used, revoked or expired. */
export function useInvitationLink(pending: readonly { invitationId: string; expired: boolean }[] | undefined) {
  const [link, setLink] = useState<InvitationLink & { listed?: boolean } | null>(null);
  const listed = pending?.some(invite => invite.invitationId === link?.id && !invite.expired);
  // The list can be a moment behind the link, so only an invitation it has shown can go missing.
  if (link && listed && !link.listed) setLink({ ...link, listed: true });
  return [link?.listed && listed === false ? null : link, setLink as (link: InvitationLink | null) => void] as const;
}
