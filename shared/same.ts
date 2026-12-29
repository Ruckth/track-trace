/** One problem that several Tickets of a Project have. */
export const SAME_LIMIT = 100;
export const SAME_UNDO_MS = 10_000;
/** After this, a line that still waits can be tried again. */
export const SAME_STUCK_MS = 60_000;
export const SAME_TITLE = 100;
/** Fixed this long ago, a Ticket is still offered as the same problem. */
export const SAME_RECENT_MS = 30 * 24 * 60 * 60_000;
/** How long a shared problem with no Tickets stays, so that Undo can put them back. */
export const SAME_EMPTY_MS = 60 * 60_000;
