/** The last thing this person did to a Ticket. It can be taken back until the Ticket changes again. */
export type LastChange = {
  kind: "status" | "assignment" | "customer" | "withdrawn";
  /** The Ticket's version after the change. Any newer version ends the offer. */
  version: number;
  /** Reports its own failure. */
  undo: () => Promise<void>;
};

const changes = new Map<string, LastChange>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

export const lastChange = (ticketId: string) => changes.get(ticketId);
export function onLastChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function rememberChange(ticketId: string, change: LastChange) {
  changes.set(ticketId, change);
  emit();
}
/** Undo of an older change leaves the offer of a newer one. */
export function forgetChange(ticketId: string, version: number) {
  if (changes.get(ticketId)?.version === version && changes.delete(ticketId)) emit();
}
export function forgetChanges() {
  changes.clear();
  emit();
}
