export type InboxTicket<Item> = { newest: Item; unread: Item[]; reasons: Item[] };

/** One row per Ticket, newest first. Its unread items say why it is here; once read, the newest does. */
export function inboxTickets<Item extends { ticketId: string; read: boolean }>(items: Item[]): InboxTicket<Item>[] {
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(item.ticketId, [...groups.get(item.ticketId) ?? [], item]);
  return [...groups.values()].map(group => {
    const unread = group.filter(item => !item.read);
    return { newest: group[0], unread, reasons: unread.length ? unread : group.slice(0, 1) };
  });
}
