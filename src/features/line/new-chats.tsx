import { Check, CircleCheck, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import { useProjectMembers } from "@/app/adapter";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { focusIsFree } from "@/lib/focus";
import { useCaptureSettings, useLineActions, useLineChats, type LineBot, type LineChat } from "./adapters/convex";
import { ChatCaptureSwitch } from "./line-capture";
import { chatSettings, chatTarget, useTask } from "./line-task";

export type AssistantState = {
  /** This deployment has the assistant. */
  offered: boolean;
  /** Its provider is connected and not paused. */
  ready: boolean;
  provider: string;
};

const chatName = (chat: LineChat) => chat.displayNameOverride ?? chat.name;
/** A chat that leaves and joins again is a new decision. */
const enrollment = (chat: LineChat) => `${chat._id}:${chat.joinedAt}`;
const mark = (chat: LineChat, seen: LineChat["state"] | number) => `${enrollment(chat)}:${seen}`;
/** The line that says what was decided, to move focus to. */
export const newChatId = (chat: LineChat) => `line-chat-${chat._id}`;
const kinds = { group: "Group", room: "Multi-person chat", user: "1:1 chat" };

/** Splits off the chats that wait for a decision, and those decided just now, which still have a next step or an Undo. */
export function useNewChats(chats: LineChat[] | undefined) {
  // What this person decided: the state while it is saved, then the chat's revision, which any later change moves on.
  const [mine, setMine] = useState<string[]>([]);
  const isNew = (chat: LineChat) => chat.state === "pending"
    || mine.some(key => key === mark(chat, chat.state) || key === mark(chat, chat.assistantRevision ?? 0));
  return {
    fresh: chats?.filter(isNew) ?? [],
    rest: chats?.filter(chat => !isNew(chat)),
    decide: (chat: LineChat, state: "active" | "rejected", write: () => Promise<{ revision: number }>) => {
      const saving = mark(chat, state);
      const saved = (...keys: string[]) => setMine(old => [...old.filter(key => key !== saving), ...keys]);
      setMine(old => [...old, saving]);
      return write().then(({ revision }) => saved(mark(chat, revision)), error => { saved(); throw error; });
    },
  };
}

/** The same chats on the Project's own LINE page, so nobody has to open a bot to find them. */
export function WaitingChats({ bot, assistant }: { bot: LineBot; assistant: AssistantState }) {
  const { fresh, decide } = useNewChats(useLineChats(bot._id));
  return <NewChats chats={fresh} bot={bot} assistant={assistant} decide={decide} named />;
}

type Decide = ReturnType<typeof useNewChats>["decide"];

export function NewChats({ chats, bot, named = false, ...rest }: {
  chats: LineChat[]; bot: LineBot; assistant: AssistantState; decide: Decide; nextFocus?: () => HTMLElement | null; named?: boolean;
}) {
  if (!chats.length) return null;
  const waiting = chats.filter(chat => chat.state === "pending").length;
  return <section className="space-y-2">
    <h3 className="font-semibold">{waiting ? `Waiting for you (${waiting})` : "New chats"}
      {named && <span className="font-normal text-muted-foreground"> · {bot.name}</span>}</h3>
    {chats.map(chat => <NewChat key={enrollment(chat)} chat={chat} bot={bot} {...rest} />)}
  </section>;
}

function NewChat({ chat, bot, assistant, decide, nextFocus }: {
  chat: LineChat; bot: LineBot; assistant: AssistantState; decide: Decide; nextFocus?: () => HTMLElement | null;
}) {
  const { updateChat, setChatState, setAssistantEnabled } = useLineActions();
  const capture = useCaptureSettings(bot.projectId);
  const { members } = useProjectMembers(bot.projectId, true, false);
  const { busy, run } = useTask();
  const [owner, setOwner] = useState<string>(chat.ownerCustomerId ?? "");
  const [removing, setRemoving] = useState(false);
  const answer = useRef<HTMLParagraphElement>(null);
  const target = chatTarget(chat);
  const place = chat.kind === "group" ? "group" : "chat";
  // The buttons change with the answer, so focus goes to the words that say what happened.
  const change = (write: () => Promise<unknown>) => run(async () => {
    const from = document.activeElement;
    await write();
    if (focusIsFree(from)) answer.current?.focus();
  });
  const approve = () => change(() => decide(chat, "active", () => updateChat({
    ...target, ...chatSettings(chat), approve: true, rejected: chat.state === "rejected",
    ownerCustomerId: members ? members.find(member => member.customerId === owner)?.customerId : chat.ownerCustomerId,
  })));
  const intake = capture?.projectEnabled && chat.kind === "group";
  const canAssist = !capture?.projectEnabled && assistant.ready && bot.state === "active";
  const next = intake ? "One step left: turn on intake for this group."
    : canAssist ? `One step left: turn on the assistant. ${chat.kind === "user" ? "The sender writes" : "Members mention"} the bot, and you review every suggestion.`
      : assistant.offered && !capture?.projectEnabled
        ? bot.state === "active" ? "To turn on the assistant, connect or resume the Project AI connection first." : "To turn on the assistant, enable this bot first."
        : "";

  return <Surface as="article" className="space-y-3">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="font-medium [overflow-wrap:anywhere]">{chatName(chat)}</p>
        <p className="text-xs text-muted-foreground">
          {kinds[chat.kind]}{chat.memberCount !== undefined && ` · ${chat.memberCount} members`} · added {new Date(chat.joinedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
        </p>
      </div>
      {chat.state !== "pending" && <Button type="button" size="sm" variant="ghost" busy={busy} aria-label={`Undo: ${chatName(chat)} waits again`}
        onClick={() => change(() => setChatState({ ...target, state: "pending", undoing: chat.assistantRevision }))}><Undo2 aria-hidden />Undo</Button>}
    </div>
    <p ref={answer} id={newChatId(chat)} tabIndex={-1} className="text-sm outline-none">
      {chat.state === "pending" ? `Approve it so this ${place}’s requests can become Tickets.`
        : chat.state === "rejected" ? `Rejected. This ${place}’s requests can’t become Tickets. You can still approve it, now or later.`
          : <><CircleCheck aria-hidden className="me-1 inline size-4 text-tone-emerald" /><strong>Approved.</strong> {next}</>}
    </p>
    {chat.state === "active" ? <>
      {intake && <ChatCaptureSwitch chat={chat} enabled={!!capture?.chats.some(item => item.chatId === chat._id && item.joinedAt === chat.joinedAt && item.enabled)} />}
      {canAssist && <>
        <Button type="button" className="w-full sm:w-auto sm:min-w-56" busy={busy} onClick={() => run(async () => {
          const from = document.activeElement;
          await setAssistantEnabled({ ...target, enabled: true });
          if (focusIsFree(from)) nextFocus?.()?.focus();
        })}>Turn on assistant</Button>
        <p className="text-xs text-muted-foreground">Tell the {place} first: messages to the bot are read by {assistant.provider}.</p>
      </>}
    </> : <>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="w-full sm:w-auto sm:min-w-56" busy={busy} onClick={approve}><Check aria-hidden />Approve chat</Button>
        {chat.state === "pending"
          ? <Button type="button" variant="ghost" className="text-muted-foreground" disabled={busy}
              onClick={() => change(() => decide(chat, "rejected", () => setChatState({ ...target, state: "rejected" })))}>Reject</Button>
          : <Button type="button" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => setRemoving(true)}>Remove</Button>}
      </div>
      <p className="text-xs text-muted-foreground">Nothing is sent to the {place}, and you can undo it.</p>
      <Field label="Ticket owner (optional)">
        <Select value={owner} disabled={busy || !members} onChange={event => setOwner(event.target.value)}>
          <option value="">Staff only</option>
          {members?.map(member => <option key={member.customerId} value={member.customerId}>{member.displayName ?? member.username}</option>)}
        </Select>
      </Field>
    </>}
    {removing && <RemoveChat chat={chat} close={() => setRemoving(false)} finalFocus={nextFocus} />}
  </Surface>;
}

export function RemoveChat({ chat, close, finalFocus }: { chat: LineChat; close: () => void; finalFocus?: () => HTMLElement | null }) {
  const { remove } = useLineActions();
  const { busy, run } = useTask(code => { if (code === "LINE_CHAT_ENROLLMENT_CHANGED") close(); });
  return <AlertDialog open onOpenChange={close} keepOpen busy={busy} finalFocus={finalFocus} title="Remove LINE chat?" confirmLabel="Remove chat"
    description={chat.kind === "user" ? `${chatName(chat)} leaves this list. Requests from this chat stop reaching the team.`
      : `The bot leaves ${chatName(chat)}. Someone must add it again to bring it back.`}
    onConfirm={() => run(async () => { await remove(chatTarget(chat)); close(); })} />;
}
