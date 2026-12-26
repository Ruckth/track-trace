export type InboxTicket<Item> = { newest: Item; unread: Item[]; reasons: Item[] };

/** One row per Ticket, notice, question from LINE or month of reports, or for the LINE suggestions, newest first. Its unread items say why it is here; once read, the newest does. */
export function inboxTickets<Item extends { ticketId?: string; noticeId?: string; questionId?: string; line?: string; reportMonth?: number; read: boolean }>(items: Item[]): InboxTicket<Item>[] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const about = item.questionId ?? item.ticketId ?? item.noticeId ?? item.line ?? `${item.reportMonth}`;
    groups.set(about, [...groups.get(about) ?? [], item]);
  }
  return [...groups.values()].map(group => {
    const unread = group.filter(item => !item.read);
    return { newest: group[0], unread, reasons: unread.length ? unread : group.slice(0, 1) };
  });
}
