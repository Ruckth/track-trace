import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** What was agreed about this issue in LINE. Asked only when something was. */
export const useAgreements = (ticketId: Id<"tickets">, wanted: boolean) => useQuery(api.agreements.forTicket, wanted ? { ticketId } : "skip");

/** Staff take the newest agreement back, and Undo puts it back. */
export function useAgreementMoves() {
  const takeBack = useMutation(api.agreements.takeBack), putBack = useMutation(api.agreements.putBack);
  return {
    takeBack: (agreementId: Id<"ticketAgreements">) => takeBack({ agreementId }),
    putBack: (agreementId: Id<"ticketAgreements">) => putBack({ agreementId }),
  };
}
