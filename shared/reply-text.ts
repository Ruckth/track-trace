/** Letters in one message. The server refuses more, so a longer text goes as several messages. */
export const MAX_REPLY_LENGTH = 2000;
/** Messages one long text may become. They are saved in one call: all of them, or none. */
export const MAX_REPLY_PARTS = 5;
/** The request id of a further part of a long text, counted from 0. */
export const partRequestId = (requestId: string, index: number) => `${requestId}:${index + 2}`;
