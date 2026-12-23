import { useRef, useState, type FormEvent } from "react";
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
import { Surface } from "@/components/ui/surface";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { focusIsFree } from "@/lib/focus";
import type { ProjectSummary } from "@/lib/types";
import { useCaptureSettings, useLineActions, useLineAiSettings, useLineBots, useLineChats, type LineBot, type LineChat } from "./adapters/convex";
import { ChatCaptureSwitch, LineCapture } from "./line-capture";
import { LineAiReviews, LineAiSetup, providerNames } from "./line-assistant";
import { chatSettings, chatTarget, lineErrors, useTask } from "./line-task";
import { NewChats, newChatId, RemoveChat, useNewChats, WaitingChats, type AssistantState } from "./new-chats";

type Result = Awaited<ReturnType<ReturnType<typeof useLineActions>["add"]>>;
function AddBot({ project, close, openBot }: {
  project: ProjectSummary; close: () => void; openBot: (id: LineBot["_id"]) => void;
}) {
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
  return <Dialog open onOpenChange={close} title="Add LINE bot">
    {result ? <div className="space-y-3 text-sm">
      <ul className="list-disc space-y-1 pl-5">
        <li>Bot credentials saved</li>
        <li>{result.success ? "Webhook connected" : lineErrors[result.reason ?? ""] ?? "Webhook setup failed."}</li>
        {result.statusCode !== undefined && <li>Webhook test returned HTTP {result.statusCode}</li>}
        <li>Turn on Use webhook and webhook redelivery.</li>
        <li>Turn on Allow bot to join group chats.</li>
        <li>Turn off auto-reply and greeting messages.</li>
      </ul>
      <Button onClick={() => openBot(result.botId)}>Open bot settings</Button>
    </div> : <form className="grid gap-3" onSubmit={submit}>
      <Field label="Bot name (optional)"><Input name="name" maxLength={120} placeholder="Use the LINE display name" /></Field>
      <Field label="Channel secret"><Input name="secret" type="password" autoComplete="off" required /></Field>
      <Field label="Channel access token"><Input name="token" type="password" autoComplete="off" required /></Field>
      <Field label="Bot language"><Select name="locale"><option value="th">ไทย</option><option value="en">English</option></Select></Field>
      <DialogFooter onCancel={close} busy={busy}><Button type="submit" busy={busy}>{busy ? "Connecting…" : "Verify and connect"}</Button></DialogFooter>
    </form>}
  </Dialog>;
}

function ChatSettings({ chat, projectId, close }: { chat: LineChat; projectId: ProjectSummary["_id"]; close: () => void }) {
  const { members } = useProjectMembers(projectId, true, false);
  const { updateChat } = useLineActions();
  const { busy, run } = useTask(code => {
    if (code === "LINE_CHAT_ENROLLMENT_CHANGED") close();
  });
  const [owner, setOwner] = useState(chat.ownerCustomerId ?? "");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      await updateChat({
        ...chatTarget(chat), ...chatSettings(chat), approve: false, ownerCustomerId: members?.find(member => member.customerId === owner)?.customerId,
        displayNameOverride: String(fields.get("name")),
      });
      close();
    });
  }
  return <Dialog open onOpenChange={close} title="Edit chat" description={chat.displayNameOverride ?? chat.name}>
    <form onSubmit={submit} className="grid gap-3">
      <Field label="Display name override"><Input name="name" defaultValue={chat.displayNameOverride} maxLength={120} placeholder={chat.name} /></Field>
      <Field label="Ticket owner"><Select value={owner} onChange={event => setOwner(event.target.value)}>
        <option value="">Staff only</option>
        {members?.map(member => <option key={member.customerId} value={member.customerId}>{member.displayName ?? member.username}</option>)}
      </Select></Field>
      <DialogFooter onCancel={close} busy={busy}><Button type="submit" busy={busy} disabled={!members}>Save</Button></DialogFooter>
    </form>
  </Dialog>;
}

function BotDetail({ bot, back, assistant }: { bot: LineBot; back: () => void; assistant: AssistantState }) {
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
    <Button variant="ghost" onClick={back}>← LINE bots</Button>
    <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold">{bot.name}</h2><Chip>{bot.state}</Chip><span className="text-sm text-muted-foreground">{bot.basicId}</span></div>
    <NewChats chats={fresh} bot={bot} assistant={assistant} decide={decide} nextFocus={() => chatsHeading.current} />
    <Surface as="section" className="grid gap-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <span>Last webhook {bot.lastWebhookAt ? new Date(bot.lastWebhookAt).toLocaleString() : "Never"}</span>
        <span>{bot.signatureFailures} signature failures</span>
      </div>
      {bot.state === "setup" && <p className="text-sm">Use Add LINE bot with credentials for this bot to resume setup.</p>}
      {bot.lastError && <Notice role={undefined}>{lineErrors[bot.lastError] ?? bot.lastError}</Notice>}
      <div className="flex gap-2"><Input readOnly value={bot.webhookUrl} aria-label="Webhook URL" />
        <Button variant="outline" onClick={() => run(async () => { await navigator.clipboard.writeText(bot.webhookUrl); toast.success("Webhook URL copied"); })}>Copy</Button>
      </div>
      <p className="text-sm text-muted-foreground">Secret ••••{bot.secretHint} · Token ••••{bot.tokenHint}</p>
      <Disclosure title="LINE console checklist">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{bot.webhookActive === undefined ? "Check that Use webhook is enabled."
            : bot.webhookActive ? "Use webhook was enabled when last verified." : "Enable Use webhook."}</li>
          <li>Enable webhook redelivery and allow the bot to join groups.</li>
          <li>Review auto-reply and greeting messages in LINE Official Account Manager.</li>
        </ul>
        <a href="https://developers.line.biz/en/docs/messaging-api/getting-started/" target="_blank" rel="noreferrer"
          className="mt-2 inline-block text-sm underline">LINE setup instructions</a>
      </Disclosure>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || bot.state === "setup"} onClick={() => setEditingCredentials(true)}>Update credentials</Button>
        <Button variant="outline" disabled={busy || bot.state === "setup"} onClick={() => run(() => actions.updateBot({ botId, enabled: bot.state === "disabled" }))}>{bot.state === "disabled" ? "Enable" : "Disable"}</Button>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Choice role="switch" disabled={busy} checked={bot.allowDirectChats}
          onChange={event => { const allowDirectChats = event.target.checked; void run(() => actions.updateBot({ botId, allowDirectChats })); }}>Auto-approve new 1:1 chats</Choice>
        <Field label="Bot language"><Select value={bot.locale} disabled={busy}
          onChange={event => { const locale = event.target.value === "en" ? "en" : "th"; void run(() => actions.updateBot({ botId, locale })); }}>
          <option value="th">ไทย</option><option value="en">English</option>
        </Select></Field>
      </div>
    </Surface>
    <section className="space-y-2">
      <h3 ref={chatsHeading} tabIndex={-1} className="font-semibold outline-none">Chats</h3>
      {!chats ? <Loading label="Loading chats…" /> : !chats.length ? <EmptyState title={fresh.length ? "No other chats yet." : "No chats yet."} /> :
        <Table><TableHeader><TableRow><TableHead>Chat</TableHead><TableHead>State</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
          <TableBody>{chats.map(chat => <TableRow key={chat._id}>
            <TableCell><span className="font-medium">{chat.displayNameOverride ?? chat.name}</span>
              <div className="text-xs text-muted-foreground">{chat.kind}{chat.memberCount !== undefined && ` · ${chat.memberCount} members`}</div></TableCell>
            <TableCell><Chip>{chat.state}</Chip></TableCell>
            <TableCell><div className="flex flex-wrap gap-1">
              {chat.state === "rejected" && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => {
                const from = document.activeElement;
                await decide(chat, "active", () => actions.updateChat({ ...chatTarget(chat), ...chatSettings(chat), approve: true, rejected: true }));
                if (focusIsFree(from)) document.getElementById(newChatId(chat))?.focus();
              })}>Approve</Button>}
              {(chat.state === "active" || chat.state === "muted") && <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(chat)}>Edit</Button>
                <Button size="sm" variant="ghost" disabled={busy}
                  onClick={() => run(() => actions.setChatState({ ...chatTarget(chat), state: chat.state === "active" ? "muted" : "active" }))}>
                  {chat.state === "active" ? "Mute" : "Unmute"}
                </Button>
              </>}
              {capture?.projectEnabled && chat.kind === "group" && chat.state === "active" && bot.state === "active" &&
                <ChatCaptureSwitch chat={chat} enabled={capture.chats.some(item => item.chatId === chat._id && item.joinedAt === chat.joinedAt && item.enabled)} />}
              {chat.state === "active" && !capture?.projectEnabled && ((assistant.ready && bot.state === "active") || chat.assistantEnabled) &&
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => actions.setAssistantEnabled({ ...chatTarget(chat), enabled: !chat.assistantEnabled }))}>{chat.assistantEnabled ? "Pause assistant" : "Enable assistant"}</Button>}
              {chat.state !== "left" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(chat)}>Remove</Button>}
            </div></TableCell>
          </TableRow>)}</TableBody></Table>}
    </section>
    {editingCredentials && <Dialog open onOpenChange={() => setEditingCredentials(false)} title="Update LINE credentials" description="Enter a new channel secret, a new access token, or both.">
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const accessToken = String(values.get("token")).trim() || undefined;
        const channelSecret = String(values.get("secret")).trim() || undefined;
        void run(async () => {
          await actions.updateCredentials({ botId, accessToken, channelSecret });
          setEditingCredentials(false);
          toast.success("Credentials updated");
        });
      }}>
        <Field label="New channel secret"><Input name="secret" type="password" autoComplete="off" /></Field>
        <Field label="New access token"><Input name="token" type="password" autoComplete="off" /></Field>
        <DialogFooter onCancel={() => setEditingCredentials(false)} busy={busy}><Button type="submit" busy={busy}>Update credentials</Button></DialogFooter>
      </form>
    </Dialog>}
    {editing && <ChatSettings chat={editing} projectId={bot.projectId} close={() => setEditing(undefined)} />}
    {confirm && <RemoveChat chat={confirm} close={() => setConfirm(undefined)} finalFocus={() => chatsHeading.current} />}
  </div>;
}

export function LineSettings({ project, selected, onSelect, owner }: {
  project: ProjectSummary; selected?: string; onSelect: (bot?: LineBot["_id"]) => void; owner: boolean;
}) {
  const bots = useLineBots(project._id);
  const ai = useLineAiSettings(project._id);
  const [adding, setAdding] = useState(false);
  const bot = bots?.find(item => item._id === selected);
  const assistant: AssistantState = {
    offered: !!ai?.releaseEnabled, ready: !!ai?.releaseEnabled && !!ai.connection?.enabled,
    provider: ai?.connection ? providerNames[ai.connection.provider] : "the AI provider",
  };
  if (bot) return <BotDetail key={bot._id} bot={bot} back={() => onSelect()} assistant={assistant} />;
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{project.name} · LINE bots</h2><Button onClick={() => setAdding(true)}>Add bot</Button></div>
    {bots?.map(bot => bot.state === "active" && <WaitingChats key={bot._id} bot={bot} assistant={assistant} />)}
    {!bots ? <Loading label="Loading LINE bots…" /> : !bots.length && <EmptyState title="No LINE bots connected." />}
    {!!bots?.length && <Surface as="ul" level="list">{bots.map(bot => <li key={bot._id}>
      <button type="button" onClick={() => onSelect(bot._id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted">
        <span>{bot.name} <span className="text-sm text-muted-foreground">{bot.basicId}</span></span><Chip>{bot.state}</Chip>
      </button>
    </li>)}</Surface>}
    <LineCapture project={project} owner={owner} />
    {ai?.releaseEnabled && <>
      {/* What waits for a decision comes before the settings. */}
      <LineAiReviews projectId={project._id} projectKey={project.key} connected={!!ai.connection?.keyHint} />
      <LineAiSetup projectId={project._id} settings={ai} owner={owner && ai.canManage} />
    </>}
    {adding && <AddBot project={project} close={() => setAdding(false)} openBot={id => { setAdding(false); onSelect(id); }} />}
  </div>;
}
