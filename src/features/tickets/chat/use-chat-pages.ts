import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { FIRST_MESSAGES, MOST_MESSAGES } from "../adapters/early-pages";
import type { TicketMessage, useConversation } from "../adapters/conversation";

type Messages = ReturnType<typeof useConversation>["messages"];
/** Something that waits for older messages: a quote, a remembered place, a search. */
type Goal = { reached: (messages: TicketMessage[]) => boolean; finish: (found: boolean) => void };

/** A whole page. The first ten can still grow into one. */
export const olderCount = (loaded: number) => loaded > FIRST_MESSAGES ? MOST_MESSAGES : MOST_MESSAGES - FIRST_MESSAGES;

/** Loads older messages: some more, or on until a message is there. */
export function useChatPages(messages: Messages) {
  const latest = useRef(messages);
  const goals = useRef<Goal[]>([]);
  const older = useCallback(() => {
    const { status, results, loadMore } = latest.current;
    if (status === "CanLoadMore") loadMore(olderCount(results.length));
  }, []);
  const check = useCallback(() => {
    const { status, results } = latest.current;
    goals.current = goals.current.filter(goal => {
      const reached = goal.reached(results);
      if (!reached && status !== "Exhausted") return true;
      goal.finish(reached);
      return false;
    });
    if (goals.current.length) older();
  }, [older]);
  useLayoutEffect(() => { latest.current = messages; });
  useEffect(check, [check, messages.results, messages.status]);
  // Whoever waits when the chat closes gets an answer too.
  useEffect(() => () => {
    const waiting = goals.current;
    goals.current = [];
    waiting.forEach(goal => goal.finish(false));
  }, []);
  const until = useCallback((reached: Goal["reached"]) => new Promise<boolean>(finish => {
    goals.current.push({ reached, finish });
    check();
  }), [check]);
  return { older, until };
}
