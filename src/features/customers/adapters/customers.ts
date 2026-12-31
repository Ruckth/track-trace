import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** The customers of a Project with their people, by name. */
export const useCustomers = (projectId: Id<"projects"> | undefined) => useQuery(api.businesses.list, projectId ? { projectId } : "skip");
export type CustomerRow = FunctionReturnType<typeof api.businesses.list>["customers"][number];

/** The same with everybody who was disabled, and the names they sign in with. */
export const useCustomersWithEverybody = (projectId: Id<"projects">) => useQuery(api.businesses.list, { projectId, everybody: true });

/** Customers of this Project that the list is too short to hold. Nothing while the list has them all. */
export const useCustomersFound = (projectId: Id<"projects">, search: string) => useQuery(api.businesses.find, search ? { projectId, search } : "skip");

/** Customers of other Projects whose name starts like this. */
export const useCustomersElsewhere = (projectId: Id<"projects">, search: string) => useQuery(api.businesses.elsewhere, search ? { projectId, search } : "skip");

/** One customer in this Project, with what was fixed in the month. Null when it is not one of its customers. */
export const useCustomer = (projectId: Id<"projects">, businessId: string | undefined, month: number) =>
  useQuery(api.businesses.get, businessId ? { projectId, businessId, month } : "skip");
export type CustomerPage = NonNullable<ReturnType<typeof useCustomer>>;

/** The newest Tickets of one customer. */
export const useCustomerLatest = (projectId: Id<"projects">, customer: Id<"businesses">) =>
  useQuery(api.tickets.pageTickets, { projectId, customer, lifecycle: "active", paginationOpts: { numItems: 5, cursor: null } });

export const useWhoTicketIsFor = (ticketId: Id<"tickets">) => useQuery(api.businesses.forTicket, { ticketId });

/** What of a person stays with the customer they leave, whatever is chosen. */
export const useWhatStays = (projectId: Id<"projects">, personId: Id<"customers">) => useQuery(api.businesses.moveStays, { projectId, personId });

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
