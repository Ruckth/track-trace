const en = { tick: (ticket: string): string => `Tick ${ticket}` };
const th: typeof en = { tick: ticket => `เลือก ${ticket}` };
export const ticketTickCopy = { en, th };
