import { useState } from "react";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { lineTexts } from "../../../shared/line-messages";
import { useLineActions, type LineBot, type LineChat } from "./adapters/convex";
import { shownName } from "../../../shared/line-chat-name";
import { useLineCopy } from "./line-copy";
import { chatTarget, useTask } from "./line-task";
import type { AssistantState } from "./new-chats";

type Mode = "off" | "suggests" | "answers";

/**
 * What the bot does with a chat's messages: nothing, suggestions for staff, or answers by itself. The last
 * sends the chat a message first, which is shown here before anything is switched.
 */
export function BotMode({ chat, bot, assistant }: { chat: LineChat; bot: LineBot; assistant: AssistantState }) {
  const copy = useLineCopy();
  const { setAssistantEnabled } = useLineActions();
  const { busy, run } = useTask();
  const [asking, setAsking] = useState(false);
  const name = shownName(chat);
  const mode: Mode = !chat.assistantEnabled ? "off" : chat.itselfAt === undefined ? "suggests" : "answers";
  const ready = assistant.ready && bot.state === "active";
  // A chat left on Answers while nothing reads: it says so, and that the messages are not read.
  const stopped = mode === "answers" ? assistant.stopped : undefined;
  const missing = !ready ? undefined : !bot.talks ? copy.answerNeedsTalk
    : assistant.answersError ? copy.answerFailed(assistant.answersError) : !assistant.answers ? copy.answerNeedsProvider
    : !chat.ownerCustomerId ? copy.answerNeedsOwner : undefined;
  const set = (enabled: boolean, itself?: boolean) => run(() => setAssistantEnabled({ ...chatTarget(chat), enabled, itself }));
  const told = chat.itselfTold === chat.joinedAt;
  const text = lineTexts[bot.locale];

  return <div className="flex w-full flex-col items-start gap-1">
    <div className="flex flex-wrap items-center gap-x-2">
      <span aria-hidden className="text-xs text-muted-foreground">{copy.assistant}</span>
      <Segmented<Mode> label={copy.assistantIn(name)} value={mode}
        onChange={next => {
          if (busy || next === mode) return;
          if (next === "answers") setAsking(true);
          else void set(next === "suggests", next === "suggests" ? false : undefined);
        }}
        options={[
          { value: "off", label: copy.modeOff },
          ...(ready || mode === "suggests" ? [{ value: "suggests" as const, label: copy.modeSuggests }] : []),
          ...((ready && !missing) || mode === "answers" ? [{ value: "answers" as const, label: copy.modeAnswers }] : []),
        ]} />
    </div>
    {(stopped || missing) && <p className="text-xs text-muted-foreground">{stopped ? copy.answerStopped(stopped) : missing}</p>}
    {!missing && !stopped && chat.told === "sending" && <p className="text-xs text-muted-foreground">{copy.telling}</p>}
    {!missing && ready && chat.told === "no" && <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs text-muted-foreground">{copy.notTold}</p>
      <Button size="sm" variant="outline" busy={busy} onClick={() => void set(true, true)}>{copy.sendAgain}</Button>
    </div>}
    {asking && <AlertDialog open onOpenChange={setAsking} title={copy.answerTitle(name)} confirmVariant="default" confirmLabel={copy.turnOn}
      description={told ? copy.answerTold : copy.answerSends(chat.kind === "user" ? 1 : chat.memberCount)}
      onConfirm={() => void set(true, true)}>
      {!told && <p lang={bot.locale} className="mt-3 whitespace-pre-wrap border-s-2 border-input ps-3 text-sm">
        {chat.kind === "user" ? text.ownWordsAlone : text.ownWords}
      </p>}
    </AlertDialog>}
  </div>;
}
