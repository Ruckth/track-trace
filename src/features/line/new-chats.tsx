import { Check, CircleCheck, Undo2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useProjectMembers } from "@/app/adapter";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Section } from "@/components/ui/section";
import { focusIsFree } from "@/lib/focus";
import { useI18n } from "@/lib/i18n";
import { chatName, shownName } from "../../../shared/line-chat-name";
import { useCaptureSettings, useLineActions, useLineChats, type LineBot, type LineChat } from "./adapters/convex";
import { ChatCaptureSwitch } from "./line-capture";
import { useLineCopy } from "./line-copy";
import { chatSettings, chatTarget, useTask } from "./line-task";

export type AssistantState = {
  /** This deployment has the assistant. */
  offered: boolean;
  /** Its provider is connected and not paused. */
  ready: boolean;
  provider: string;
  /** Why no message is read now, though a connection was made. */
  stopped?: "paused" | "disconnected";
  /** Why the answering model failed the connection test. */
  answersError?: string;
  /** The connection is to a model that may answer chats by itself. */
  answers: boolean;
};

/** A chat that leaves and joins again is a new decision. */
const enrollment = (chat: LineChat) => `${chat._id}:${chat.joinedAt}`;
const mark = (chat: LineChat, seen: LineChat["state"] | number) => `${enrollment(chat)}:${seen}`;
/** The line that says what was decided, to move focus to. */
export const newChatId = (chat: LineChat) => `line-chat-${chat._id}`;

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
  const copy = useLineCopy();
  if (!chats.length) return null;
  const waiting = chats.filter(chat => chat.state === "pending").length;
  return <section className="space-y-2">
    <h3 className="font-semibold">{waiting ? copy.waitingForYou(waiting) : copy.newChats}
      {named && <span className="font-normal text-muted-foreground"> · {bot.name}</span>}</h3>
    {chats.map(chat => <NewChat key={enrollment(chat)} chat={chat} bot={bot} {...rest} />)}
  </section>;
}

function NewChat({ chat, bot, assistant, decide, nextFocus }: {
  chat: LineChat; bot: LineBot; assistant: AssistantState; decide: Decide; nextFocus?: () => HTMLElement | null;
}) {
  const copy = useLineCopy();
  const { formatDate } = useI18n();
  const { updateChat, setChatState, setAssistantEnabled } = useLineActions();
  const capture = useCaptureSettings(bot.projectId);
  const { members } = useProjectMembers(bot.projectId, true, false);
  const { busy, run } = useTask();
  const [owner, setOwner] = useState<string>(chat.ownerCustomerId ?? "");
  const [news, setNews] = useState(chat.notify !== "off");
  const [removing, setRemoving] = useState(false);
  // Untouched, the field follows the name we have: LINE's may be read while the card is open.
  const [typed, setTyped] = useState<string>();
  const name = typed ?? chat.displayNameOverride ?? chat.name ?? "";
  const answer = useRef<HTMLParagraphElement>(null);
  const target = chatTarget(chat);
  // The buttons change with the answer, so focus goes to the words that say what happened.
  const change = (write: () => Promise<unknown>) => run(async () => {
    const from = document.activeElement;
    await write();
    if (focusIsFree(from)) answer.current?.focus();
  });
  const approve = () => change(() => decide(chat, "active", () => updateChat({
    ...target, ...chatSettings(chat), approve: true, rejected: chat.state === "rejected", notify: news ? "own" : "off",
    displayNameOverride: name, ownerCustomerId: members ? members.find(member => member.customerId === owner)?.customerId : chat.ownerCustomerId,
  })));
  const intake = capture?.projectEnabled && chat.kind === "group";
  const canAssist = !capture?.projectEnabled && assistant.ready && bot.state === "active";
  const next = intake ? copy.nextIntake
    : canAssist ? copy.nextAssistant(chat.kind)
      : assistant.offered && !capture?.projectEnabled ? bot.state === "active" ? copy.nextConnection : copy.nextEnableBot : "";

  return <Section as="article" className="space-y-3">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="font-medium [overflow-wrap:anywhere]">{shownName(chat)}</p>
        <p className="text-xs text-muted-foreground">
          {copy.chatKinds[chat.kind]}{chat.memberCount !== undefined && ` · ${copy.members(chat.memberCount)}`} · {copy.added(formatDate(chat.joinedAt))}
        </p>
      </div>
      {chat.state !== "pending" && <Button type="button" size="sm" variant="ghost" busy={busy} aria-label={copy.waitsAgain(chatName(chat))}
        onClick={() => change(() => setChatState({ ...target, state: "pending", undoing: chat.assistantRevision }))}><Undo2 aria-hidden />{copy.undo}</Button>}
    </div>
    <p ref={answer} id={newChatId(chat)} tabIndex={-1} className="text-sm outline-none">
      {chat.state === "pending" ? copy.approveWhy(chat.kind)
        : chat.state === "rejected" ? copy.rejectedNow(chat.kind)
          : <><CircleCheck aria-hidden className="me-1 inline size-4 text-tone-emerald" /><strong>{copy.approvedNow}</strong> {next}</>}
    </p>
    {chat.state === "active" ? <>
      {intake && <ChatCaptureSwitch chat={chat} enabled={!!capture?.chats.some(item => item.chatId === chat._id && item.joinedAt === chat.joinedAt && item.enabled)} />}
      {canAssist && <>
        <Button type="button" busy={busy} onClick={() => run(async () => {
          const from = document.activeElement;
          await setAssistantEnabled({ ...target, enabled: true });
          if (focusIsFree(from)) nextFocus?.()?.focus();
        })}>{copy.turnOnAssistant}</Button>
        <p className="text-xs text-muted-foreground">{copy.tellFirst(chat.kind, assistant.provider)}</p>
      </>}
    </> : <form className="space-y-3" onSubmit={event => { event.preventDefault(); approve(); }}>
      <Field label={copy.chatName}><Input value={name} maxLength={120} placeholder={shownName({ kind: chat.kind })} disabled={busy} autoComplete="off"
        onChange={event => setTyped(event.target.value)} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" busy={busy}><Check aria-hidden />{copy.approveChat}</Button>
        {chat.state === "pending"
          ? <Button type="button" variant="ghost" className="text-muted-foreground" disabled={busy}
              onClick={() => change(() => decide(chat, "rejected", () => setChatState({ ...target, state: "rejected" })))}>{copy.reject}</Button>
          : <Button type="button" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => setRemoving(true)}>{copy.remove}</Button>}
      </div>
      <p className="text-xs text-muted-foreground">{bot.talks && news ? copy.nothingSentNow : copy.nothingSent(chat.kind)}</p>
      <Field label={copy.ticketOwnerOptional}>
        <Select value={owner} disabled={busy || !members} onChange={event => setOwner(event.target.value)}>
          <option value="">{copy.staffOnly}</option>
          {members?.map(member => <option key={member.customerId} value={member.customerId}>{member.displayName ?? member.username}</option>)}
        </Select>
      </Field>
      {bot.talks && <NewsChoice kind={chat.kind} owned={!!owner} checked={news} disabled={busy} onChange={setNews} />}
    </form>}
    {removing && <RemoveChat chat={chat} close={() => setRemoving(false)} finalFocus={nextFocus} />}
  </Section>;
}

/** Whether the bot tells the chat what happens to its Tickets. */
export function NewsChoice({ kind, owned, checked, disabled, onChange }: {
  kind: LineChat["kind"]; owned: boolean; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void;
}) {
  const copy = useLineCopy();
  const hint = useId();
  return <div>
    <Choice role="switch" checked={checked} disabled={disabled} aria-describedby={hint} onChange={event => onChange(event.target.checked)}>{copy.news(kind)}</Choice>
    <p id={hint} className="text-xs text-muted-foreground">{checked && !owned ? copy.newsNoOwner : copy.newsWhat}</p>
  </div>;
}

export function RemoveChat({ chat, close, finalFocus }: { chat: LineChat; close: () => void; finalFocus?: () => HTMLElement | null }) {
  const copy = useLineCopy();
  const { remove } = useLineActions();
  const { busy, run } = useTask(code => { if (code === "LINE_CHAT_ENROLLMENT_CHANGED") close(); });
  return <AlertDialog open onOpenChange={close} keepOpen busy={busy} finalFocus={finalFocus} title={copy.removeTitle} confirmLabel={copy.removeChat}
    description={(chat.kind === "user" ? copy.removeUser : copy.removeGroup)(chatName(chat))}
    onConfirm={() => run(async () => { await remove(chatTarget(chat)); close(); })} />;
}
