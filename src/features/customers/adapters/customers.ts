import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** The customers of a Project with their people, by name. */
export const useCustomers = (projectId: Id<"projects"> | undefined) => useQuery(api.businesses.list, projectId ? { projectId } : "skip");
export type CustomerRow = FunctionReturnType<typeof api.businesses.list>["customers"][number];

/** Customers of other Projects whose name starts like this. */
export const useCustomersElsewhere = (projectId: Id<"projects">, search: string) => useQuery(api.businesses.elsewhere, search ? { projectId, search } : "skip");

/** One customer in this Project. Null when it is not one of its customers. */
export const useCustomer = (projectId: Id<"projects">, businessId: string | undefined) =>
  useQuery(api.businesses.get, businessId ? { projectId, businessId } : "skip");
export type CustomerPage = NonNullable<ReturnType<typeof useCustomer>>;

/** The newest Tickets of one customer. */
export const useCustomerLatest = (projectId: Id<"projects">, customer: Id<"businesses">) =>
  useQuery(api.tickets.pageTickets, { projectId, customer, lifecycle: "active", paginationOpts: { numItems: 5, cursor: null } });

export const useWhoTicketIsFor = (ticketId: Id<"tickets">) => useQuery(api.businesses.forTicket, { ticketId });

export function useCustomerActions() {
  return {
    create: useMutation(api.businesses.create),
    rename: useMutation(api.businesses.rename),
    move: useMutation(api.businesses.movePerson),
    choose: useMutation(api.businesses.setTicketCustomer),
    undoChoice: useMutation(api.businesses.undoTicketCustomer),
  };
}

/** What only the Owner does with the people of a customer. */
export function usePeopleActions(projectId: Id<"projects">, owner: boolean) {
  return {
    invitations: useQuery(api.identity.listCustomerInvitations, owner ? { projectId } : "skip"),
    invite: useMutation(api.identity.createCustomerInvitation),
    revoke: useMutation(api.identity.revokeCustomerInvitation),
    remove: useMutation(api.projects.removeProjectMember),
    setAccess: useMutation(api.identity.setCustomerAccess),
  };
}
export type Invitation = NonNullable<ReturnType<typeof usePeopleActions>["invitations"]>[number];
