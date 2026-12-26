/** Three short lines that can go with a resolved Ticket. The customer reads them. */
export const CLOSING_LIMIT = 300;
export type Closing = { problem: string; changed: string; /** What the customer has to do. */ todo?: string };
/** `ai`: a draft that nobody wrote by hand. Nothing writes it yet. */
export type ClosingAuthor = "staff" | "agent" | "ai";

export const CLOSING_RULE = `Problem and changed are needed; each line has at most ${CLOSING_LIMIT} characters and no line break.`;

function line(value: string) {
  const text = value.trim();
  if (/[\r\n\u2028\u2029]/.test(text) || Array.from(text).length > CLOSING_LIMIT) throw new Error("CLOSING_INVALID");
  return text;
}

export function cleanClosing(input: Closing): Closing {
  const problem = line(input.problem), changed = line(input.changed), todo = line(input.todo ?? "");
  if (!problem || !changed) throw new Error("CLOSING_INVALID");
  return { problem, changed, ...(todo ? { todo } : {}) };
}

export const sameClosing = (a: Closing, b: Closing) => a.problem === b.problem && a.changed === b.changed && a.todo === b.todo;
