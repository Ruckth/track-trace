import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useProjectMembers } from "@/app/adapter";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { Rows, Section } from "@/components/ui/section";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { focusIsFree } from "@/lib/focus";
import { useI18n } from "@/lib/i18n";
import { chatName, shownName } from "../../../shared/line-chat-name";
import type { ProjectSummary } from "@/lib/types";
import { BotMode } from "./bot-mode";
import { useCaptureSettings, useLineActions, useLineAiSettings, useLineBots, useLineChats, useLinePeople, useReadLineNames, useSetTeam, type LineBot, type LineChat } from "./adapters/convex";
import { ChatCaptureSwitch, LineCapture } from "./line-capture";
import { LineAiReviews, LineAiSetup, providerNames } from "./line-assistant";
import { LineNotices } from "./line-notices";
import { AnswerQuestion } from "./answer-question";
import { ReadyAnswers } from "./ready-answers";
import { LineWorkQuestion } from "./line-work";
import { useLineCopy } from "./line-copy";
import { chatSettings, chatTarget, useTask } from "./line-task";
import { NewChats, newChatId, NewsChoice, RemoveChat, useNewChats, WaitingChats, type AssistantState } from "./new-chats";

const consoleURL = "https://developers.line.biz/console/";
const setupURL = "https://developers.line.biz/en/docs/messaging-api/getting-started/";
function LineLink({ href, children }: { href: string; children: string }) {
  return <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-h-control-sm items-center text-sm underline underline-offset-4">{children}</a>;
}

type Result = Awaited<ReturnType<ReturnType<typeof useLineActions>["add"]>>;
function AddBot({ project, close, openBot }: {
  project: ProjectSummary; close: () => void; openBot: (id: LineBot["_id"]) => void;
}) {
  const copy = useLineCopy();
  const { add } = useLineActions();
  const { busy, run } = useTask();
  const [result, setResult] = useState<Result>();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run(async () => {
      const result = await add({
        projectId: project._id, name: String(values.get("name")),
        channelSecret: String(values.get("secret")), accessToken: String(values.get("token")),
        locale: values.get("locale") === "en" ? "en" : "th",
      });
      form.reset();
      if (result.success) openBot(result.botId);
      else setResult(result);
    });
  }
  return <Dialog open onOpenChange={close} title={copy.addBotTitle}>
    {result ? <div className="space-y-3 text-sm">
      <ul className="list-disc space-y-1 pl-5">
        <li>{copy.credentialsSaved}</li>
        <li>{result.success ? copy.webhookConnected : copy.errors[result.reason ?? ""] ?? copy.webhookFailed}</li>
        {result.statusCode !== undefined && <li>{copy.webhookTest(result.statusCode)}</li>}
        <li>{copy.turnOnWebhook}</li>
        <li>{copy.turnOnGroups}</li>
        <li>{copy.turnOffAuto}</li>
      </ul>
      <Button onClick={() => openBot(result.botId)}>{copy.openBot}</Button>
    </div> : <form className="grid gap-3" onSubmit={submit}>
      <div>
        <p className="text-sm text-muted-foreground">{copy.whereToFind}</p>
        <div className="flex flex-wrap gap-x-4"><LineLink href={consoleURL}>{copy.openConsole}</LineLink><LineLink href={setupURL}>{copy.setupInstructions}</LineLink></div>
      </div>
      <Field label={copy.botName}><Input name="name" maxLength={120} placeholder={copy.botNamePlaceholder} /></Field>
      <Field label={copy.channelSecret}><Input name="secret" type="password" autoComplete="off" required /></Field>
      <Field label={copy.channelToken}><Input name="token" type="password" autoComplete="off" required /></Field>
      <Field label={copy.botLanguage}><Select name="locale"><option value="th">ไทย</option><option value="en">English</option></Select></Field>
      <DialogFooter onCancel={close} busy={busy}><Button type="submit" busy={busy}>{busy ? copy.connecting : copy.connect}</Button></DialogFooter>
    </form>}
  </Dialog>;
}

function ChatSettings({ chat, bot, close }: { chat: LineChat; bot: LineBot; close: () => void }) {
  const copy = useLineCopy();
  const { members } = useProjectMembers(bot.projectId, true, false);
  const { updateChat } = useLineActions();
  const { busy, run } = useTask(code => {
    if (code === "LINE_CHAT_ENROLLMENT_CHANGED") close();
  });
  const [owner, setOwner] = useState(chat.ownerCustomerId ?? "");
  const [news, setNews] = useState(chat.notify !== "off");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      await updateChat({
        ...chatTarget(chat), ...chatSettings(chat), approve: false, ownerCustomerId: members?.find(member => member.customerId === owner)?.customerId,
        displayNameOverride: String(fields.get("name")), notify: news ? "own" : "off",
      });
      close();
    });
  }
  return <Dialog open onOpenChange={close} title={copy.editChat} description={chatName(chat)}>
    <form onSubmit={submit} className="grid gap-3">
      <Field label={copy.displayName}><Input name="name" defaultValue={chat.displayNameOverride} maxLength={120} placeholder={chat.name ?? shownName({ kind: chat.kind })} /></Field>
      <Field label={copy.ticketOwner}><Select value={owner} onChange={event => setOwner(event.target.value)}>
        <option value="">{copy.staffOnly}</option>
        {members?.map(member => <option key={member.customerId} value={member.customerId}>{member.displayName ?? member.username}</option>)}
      </Select></Field>
      {bot.talks && <NewsChoice kind={chat.kind} owned={!!owner} checked={news} onChange={setNews} />}
      <LinePeople chatId={chat._id} />
      <DialogFooter onCancel={close} busy={busy}><Button type="submit" busy={busy} disabled={!members}>{copy.save}</Button></DialogFooter>
    </form>
  </Dialog>;
}

/** A colleague writes in many customers' chats. Marked once, they are Team in all of this bot's, at once. */
function LinePeople({ chatId }: { chatId: LineChat["_id"] }) {
  const copy = useLineCopy();
  const people = useLinePeople(chatId);
  const setTeam = useSetTeam();
  const { busy, run } = useTask();
  const [changing, setChanging] = useState<string>();
  if (!people?.length) return null;
  return <Section as="section" aria-label={copy.people}>
    <h3 className="text-sm font-medium">{copy.people}</h3>
    <Rows className="max-h-56 overflow-y-auto border-b-0">{people.map(({ personId, name, team }) => <li key={personId} className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="min-w-0 [overflow-wrap:anywhere]">{name || "LINE"}</span>
      <Button type="button" size="sm" variant={team ? "default" : "outline"} aria-pressed={team} aria-label={copy.teamNamed(name || "LINE")} busy={busy && changing === personId}
        onClick={() => { setChanging(personId); void run(() => setTeam({ personId, team: !team })); }}>{copy.team}</Button>
    </li>)}</Rows>
  </Section>;
}

const month = new Intl.DateTimeFormat("en", { timeZone: "Asia/Bangkok", year: "numeric", month: "numeric" });
/** LINE counts each message once for every person in the chat, so a plan can run out early. */
function MessagesUsed({ quota }: { quota: LineBot["quota"] }) {
  const copy = useLineCopy();
  // LINE starts again each month. The count from before says nothing then.
  if (quota?.limit === undefined || month.format(quota.checkedAt) !== month.format(Date.now())) return null;
  const words = copy.messages(quota.used, quota.limit);
  return quota.used < quota.limit * 0.8 ? <p className="text-sm">{words}</p>
    : <Notice tone="warning" role={undefined}>{words}{quota.used >= quota.limit && <> · {copy.messagesOut}</>}</Notice>;
}

function BotDetail({ bot, back, assistant }: { bot: LineBot; back: () => void; assistant: AssistantState }) {
  const copy = useLineCopy();
  const { formatDate } = useI18n();
  const all = useLineChats(bot._id);
  const { fresh, rest: chats, decide } = useNewChats(all);
  const chatsHeading = useRef<HTMLHeadingElement>(null);
  const capture = useCaptureSettings(bot.projectId);
  const actions = useLineActions();
  const [editingCredentials, setEditingCredentials] = useState(false);
  const [editing, setEditing] = useState<LineChat>();
  const [confirm, setConfirm] = useState<LineChat>();
  const { busy, run } = useTask();
  const botId = bot._id;
  return <div className="space-y-5">
    <Button variant="ghost" onClick={back}>← {copy.bots}</Button>
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold">{bot.name}</h2><Chip>{copy.botStates[bot.state]}</Chip><span className="text-sm text-muted-foreground">{bot.basicId}</span></div>
    <NewChats chats={fresh} bot={bot} assistant={assistant} decide={decide} nextFocus={() => chatsHeading.current} />
    <Section as="section" className="grid gap-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <span>{copy.lastWebhook(bot.lastWebhookAt ? formatDate(bot.lastWebhookAt) : undefined)}</span>
        <span>{copy.signatureFailures(bot.signatureFailures)}</span>
      </div>
      {bot.state === "setup" && <p className="text-sm">{copy.resumeSetup}</p>}
      {bot.talks && <MessagesUsed quota={bot.quota} />}
      {bot.lastError && <Notice role={undefined}>{copy.errors[bot.lastError] ?? bot.lastError}</Notice>}
      <div className="flex items-center gap-2"><Input readOnly value={bot.webhookUrl} aria-label={copy.webhookUrl} />
        <Button variant="outline" onClick={() => run(async () => { await navigator.clipboard.writeText(bot.webhookUrl); toast.success(copy.webhookCopied); })}>{copy.copy}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{copy.hints(bot.secretHint, bot.tokenHint)}</p>
      <Disclosure title={copy.checklist}>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{bot.webhookActive === undefined ? copy.webhookUnknown : bot.webhookActive ? copy.webhookOn : copy.webhookOff}</li>
          <li>{copy.checkRedelivery}</li>
          <li>{copy.checkGreeting}</li>
        </ul>
        <LineLink href={setupURL}>{copy.setupInstructions}</LineLink>
      </Disclosure>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || bot.state === "setup"} onClick={() => setEditingCredentials(true)}>{copy.updateCredentials}</Button>
        <Button variant="outline" disabled={busy || bot.state === "setup"} onClick={() => run(() => actions.updateBot({ botId, enabled: bot.state === "disabled" }))}>{bot.state === "disabled" ? copy.enable : copy.disable}</Button>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Choice role="switch" disabled={busy} checked={bot.allowDirectChats}
          onChange={event => { const allowDirectChats = event.target.checked; void run(() => actions.updateBot({ botId, allowDirectChats })); }}>{copy.autoApprove}</Choice>
        <Field label={copy.botLanguage}><Select value={bot.locale} disabled={busy}
          onChange={event => { const locale = event.target.value === "en" ? "en" : "th"; void run(() => actions.updateBot({ botId, locale })); }}>
          <option value="th">ไทย</option><option value="en">English</option>
        </Select></Field>
      </div>
    </Section>
    <section className="space-y-2">
      <h3 ref={chatsHeading} tabIndex={-1} className="font-semibold outline-none">{copy.chats}</h3>
      {!chats ? <Loading label={copy.loadingChats} /> : !chats.length ? <EmptyState title={fresh.length ? copy.noOtherChats : copy.noChats} /> :
        <Table><TableHeader><TableRow><TableHead>{copy.chat}</TableHead><TableHead>{copy.state}</TableHead><TableHead>{copy.actions}</TableHead></TableRow></TableHeader>
          <TableBody>{chats.map(chat => {
            const assists = chat.state === "active" && !capture?.projectEnabled && ((assistant.ready && bot.state === "active") || chat.assistantEnabled);
            return <Fragment key={chat._id}><TableRow className={assists ? "border-0" : undefined}>
            <TableCell><span className="font-medium">{shownName(chat)}</span>
              <div className="text-xs text-muted-foreground">{copy.chatKinds[chat.kind]}{chat.memberCount !== undefined && ` · ${copy.members(chat.memberCount)}`}
                {!(chat.displayNameOverride ?? chat.name) && ` · ${copy.added(formatDate(chat.joinedAt))}`}</div></TableCell>
            <TableCell><Chip>{copy.chatStates[chat.state]}</Chip></TableCell>
            <TableCell><div className="flex flex-wrap gap-1">
              {chat.state === "rejected" && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => {
                const from = document.activeElement;
                await decide(chat, "active", () => actions.updateChat({ ...chatTarget(chat), ...chatSettings(chat), approve: true, rejected: true }));
                if (focusIsFree(from)) document.getElementById(newChatId(chat))?.focus();
              })}>{copy.approve}</Button>}
              {(chat.state === "active" || chat.state === "muted") && <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(chat)}>{copy.edit}</Button>
                <Button size="sm" variant="ghost" disabled={busy}
                  onClick={() => run(() => actions.setChatState({ ...chatTarget(chat), state: chat.state === "active" ? "muted" : "active" }))}>
                  {chat.state === "active" ? copy.mute : copy.unmute}
                </Button>
              </>}
              {capture?.projectEnabled && chat.kind === "group" && chat.state === "active" && bot.state === "active" &&
                <ChatCaptureSwitch chat={chat} enabled={capture.chats.some(item => item.chatId === chat._id && item.joinedAt === chat.joinedAt && item.enabled)} />}
              {chat.state !== "left" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(chat)}>{copy.remove}</Button>}
            </div></TableCell>
          </TableRow>
          {/* A row of its own: a phone has no room for three choices beside the chat's name. */}
          {assists && <TableRow><TableCell colSpan={3} className="pt-0"><BotMode chat={chat} bot={bot} assistant={assistant} /></TableCell></TableRow>}
          </Fragment>;
          })}</TableBody></Table>}
    </section>
    {editingCredentials && <Dialog open onOpenChange={() => setEditingCredentials(false)} title={copy.credentialsTitle} description={copy.credentialsHint}>
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const accessToken = String(values.get("token")).trim() || undefined;
        const channelSecret = String(values.get("secret")).trim() || undefined;
        void run(async () => {
          await actions.updateCredentials({ botId, accessToken, channelSecret });
          setEditingCredentials(false);
          toast.success(copy.credentialsUpdated);
        });
      }}>
        <Field label={copy.newSecret}><Input name="secret" type="password" autoComplete="off" /></Field>
        <Field label={copy.newToken}><Input name="token" type="password" autoComplete="off" /></Field>
        <DialogFooter onCancel={() => setEditingCredentials(false)} busy={busy}><Button type="submit" busy={busy}>{copy.updateCredentials}</Button></DialogFooter>
      </form>
    </Dialog>}
    {editing && <ChatSettings chat={editing} bot={bot} close={() => setEditing(undefined)} />}
    {confirm && <RemoveChat chat={confirm} close={() => setConfirm(undefined)} finalFocus={() => chatsHeading.current} />}
  </div>;
}

export function LineSettings({ project, selected, onSelect, owner, notice }: {
  project: ProjectSummary; selected?: string; onSelect: (bot?: LineBot["_id"]) => void; owner: boolean;
  /** Opened for this notice, where the page starts at the news to groups, or for a question, as `question:{id}`. */
  notice?: string;
}) {
  const copy = useLineCopy();
  const bots = useLineBots(project._id);
  const ai = useLineAiSettings(project._id);
  const [adding, setAdding] = useState(false);
  const question = notice?.startsWith("question:") ? notice.slice("question:".length) : undefined;
  const [asked, setAsked] = useState(question);
  const readNames = useReadLineNames();
  // Nothing waits for it: a name that comes back shows by itself, and without one the page reads as before.
  useEffect(() => { void readNames({ projectId: project._id }).catch(() => {}); }, [readNames, project._id]);
  const bot = bots?.find(item => item._id === selected);
  const assistant: AssistantState = {
    offered: !!ai?.releaseEnabled, ready: !!ai?.releaseEnabled && !!ai.connection?.enabled,
    provider: ai?.connection ? providerNames[ai.connection.provider] : copy.someProvider,
    answers: !!ai?.answersItself, answersError: ai?.answersError,
    stopped: !ai || (ai.releaseEnabled && ai.connection?.enabled) ? undefined : ai.connection?.keyHint ? "paused" : "disconnected",
  };
  if (bot) return <BotDetail key={bot._id} bot={bot} back={() => onSelect()} assistant={assistant} />;
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{copy.projectBots(project.name)}</h2><Button onClick={() => setAdding(true)}>{copy.addBot}</Button></div>
    {bots?.map(bot => bot.state === "active" && <WaitingChats key={bot._id} bot={bot} assistant={assistant} />)}
    {!bots ? <Loading label={copy.loadingBots} /> : !bots.length && <EmptyState title={copy.noBots} />}
    {/* Each part below starts with its own line. */}
    {!!bots?.length && <Rows className="border-b-0">{bots.map(bot => <li key={bot._id}>
      <button type="button" onClick={() => onSelect(bot._id)} className="flex w-full items-center justify-between gap-3 px-1 py-3 text-left hover:bg-muted">
        <span>{bot.name} <span className="text-sm text-muted-foreground">{bot.basicId}</span></span><Chip className="shrink-0 whitespace-nowrap">{copy.botStates[bot.state]}</Chip>
      </button>
    </li>)}</Rows>}
    {/* What waits for a decision comes first, and the settings last. */}
    {ai?.releaseEnabled && <LineAiReviews projectId={project._id} projectKey={project.key} connected={!!ai.connection?.keyHint} />}
    {!!bots?.length && <ReadyAnswers project={project} ask={setAsked} />}
    {!!bots?.length && <LineNotices project={project} show={question ? undefined : notice} />}
    {asked && <AnswerQuestion key={asked} id={asked} close={() => setAsked(undefined)} />}
    <LineCapture project={project} owner={owner} />
    {ai?.releaseEnabled && <>
      {/* The bot asks it of issues it opened, which takes the assistant. */}
      {!!bots?.length && <LineWorkQuestion projectId={project._id} />}
      {/* Without a bot there is nothing for the assistant to read. A saved key stays within reach. */}
      {(!!bots?.length || !!ai.connection?.keyHint) && <LineAiSetup projectId={project._id} settings={ai} owner={owner && ai.canManage} />}
    </>}
    {adding && <AddBot project={project} close={() => setAdding(false)} openBot={id => { setAdding(false); onSelect(id); }} />}
  </div>;
}
