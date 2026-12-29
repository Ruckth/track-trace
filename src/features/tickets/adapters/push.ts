import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";

/** For the settings in the inbox. `endpoint` is this browser's, null without one, and undefined while that is looked up. */
export function usePushDevices(endpoint: string | null | undefined) {
  return {
    state: useQuery(api.push.state, endpoint === undefined ? "skip" : endpoint ? { endpoint } : {}),
    register: useMutation(api.push.register),
    remove: useMutation(api.push.remove),
    removeThis: useMutation(api.push.removeThis),
  };
}

/** Tells the server that this browser's sign-in is the one to send to. */
export const usePushRenew = () => useMutation(api.push.renew);
