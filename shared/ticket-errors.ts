/** The failure type and exit codes shared by the Ticket CLI, SDK and remote tools. */

export const EXIT = {
  ok: 0,
  internal: 1,
  usage: 2,
  invalidInput: 3,
  auth: 4,
  conflict: 5,
  remote: 6,
} as const;

type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export class TicketCliError extends Error {
  constructor(readonly code: string, message: string, readonly exitCode: number, readonly hint?: string) {
    super(message);
    this.name = "TicketCliError";
  }
}

/** A failure that also says which request id makes a retry safe. */
export class TicketError extends TicketCliError {
  constructor(source: TicketCliError, readonly requestId?: string, readonly cleanupUnknown = false) {
    super(source.code, source.message, source.exitCode, source.hint);
    this.name = "TicketError";
  }
}

/** The command was well formed but the Ticket input was not: exit 3. */
export function inputError(code: string, message: string) {
  return new TicketCliError(code, message, EXIT.invalidInput);
}
