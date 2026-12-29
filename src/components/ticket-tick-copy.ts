const en = { tick: (ticket: string): string => `Tick ${ticket}`, column: "Tick" };
const th: typeof en = { tick: ticket => `เลือก ${ticket}`, column: "เลือก" };
export const ticketTickCopy = { en, th };
