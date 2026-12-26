import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { bangkokClock, lineTexts, nightNear, type LineLocale } from "../../../shared/line-messages";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Rows } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { useSecondsLeft } from "@/lib/held-action";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { useLineNoticeActions, useLineNotices, type LineNotice, type NoticeCount } from "./adapters/convex";
import { useNoticeCopy, type NoticeCopy } from "./notice-copy";

const problemIn = (copy: NoticeCopy, error: unknown) => {
  const code = error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
  return { code, words: (code && copy.errors[code]) || copy.failedChange };
};

/** Write once to the ticked groups, or tell them it works again. */
function NoticeSheet({ project, noticeId, close, sent }: {
  project: ProjectSummary; noticeId?: LineNotice["noticeId"]; close: () => void; sent: (noticeId: LineNotice["noticeId"]) => void;
}) {
  const copy = useNoticeCopy();
  const { language } = useI18n();
  const { count, send, end } = useLineNoticeActions();
  const ending = noticeId !== undefined;
  const [counted, setCounted] = useState<NoticeCount>();
  const [problem, setProblem] = useState<string>();
  const [off, setOff] = useState<string[]>([]);
  const [kind, setKind] = useState<"problem" | "planned">("problem");
  const [text, setText] = useState<Record<LineLocale, string>>(ending
    ? { th: lineTexts.th.worksAgain, en: lineTexts.en.worksAgain } : { th: "", en: "" });
  const [next, setNext] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  // State lags a second press by a render; this does not.
  const sending = useRef(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const night = nightNear(useMinute());

  const read = useCallback(() => {
    setCounted(undefined);
    void count({ projectId: project._id, noticeId }).then(setCounted, error => setProblem(problemIn(copy, error).words));
  }, [count, project._id, noticeId, copy]);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    read();
  }, [read]);

  const ticked = counted?.chats.filter(chat => chat.people !== undefined && !off.includes(chat.chatId)) ?? [];
  // Before the groups are known, or with none ticked, both languages stay open.
  const needed = (["th", "en"] as const).filter(locale => !ticked.length || ticked.some(chat => chat.locale === locale));
  const bots = counted?.bots.map(bot => {
    const mine = ticked.filter(chat => chat.botId === bot.botId);
    return { ...bot, name: mine[0]?.botName, messages: mine.reduce((total, chat) => total + chat.people!, 0) };
  }).filter(bot => bot.messages) ?? [];
  const short = bots.some(bot => bot.left !== undefined && bot.messages > bot.left);
  const missing = (locale: LineLocale) => ticked.some(chat => chat.locale === locale) && !text[locale].trim();

  function submit(morning: boolean) {
    if (sending.current) return;
    setTried(true);
    setProblem(undefined);
    if (needed.some(missing)) return;
    sending.current = true;
    setBusy(true);
    const chats = ticked.map(({ chatId, joinedAt }) => ({ chatId, joinedAt }));
    const words = { textTh: needed.includes("th") ? text.th : undefined, textEn: needed.includes("en") ? text.en : undefined };
    const nextAt = kind === "problem" && next ? bangkokClock(next, Date.now()) : undefined;
    const going = noticeId ? end({ projectId: project._id, noticeId, chats, morning, ...words }).then(() => noticeId)
      : send({ projectId: project._id, kind, chats, morning, requestId, nextAt, ...words });
    void going.then(sent, error => {
      const { code, words } = problemIn(copy, error);
      setProblem(words);
      // What LINE or the chats say has changed, so it is read again.
      if (code === "LINE_CHAT_STATE_CHANGED" || code === "LINE_NOTICE_GROUP_UNREADABLE" || code === "LINE_NOTICE_LIMIT") read();
      sending.current = false;
      setBusy(false);
    });
  }
  const ready = !!ticked.length && !short;

  // It stays open while it sends, so the words and what went wrong are not lost.
  return <Dialog open onOpenChange={close} dismissible={!busy} title={ending ? copy.worksAgain : copy.write}>
    <form className="grid gap-3" onSubmit={(event: FormEvent) => { event.preventDefault(); if (ready) submit(night); }}>
      {!ending && <Segmented label={copy.kind} value={kind} onChange={setKind}
        options={[{ value: "problem", label: copy.problem }, { value: "planned", label: copy.planned }]} />}
      {needed.map(locale => <Field key={locale} label={locale === "th" ? copy.textTh : copy.textEn}
        error={tried && missing(locale) ? locale === "th" ? copy.needsTh : copy.needsEn : undefined}>
        <Textarea grow lang={locale} maxLength={1_000} value={text[locale]} onChange={event => setText(old => ({ ...old, [locale]: event.target.value }))} />
      </Field>)}
      {!ending && kind === "problem" && <Field label={copy.nextAt} hint={next ? copy.alsoReads(lineTexts[language].nextNews(next)) : undefined}>
        <Input type="time" className="w-36" value={next} onChange={event => setNext(event.target.value)} />
      </Field>}
      {!counted ? problem ? <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => { setProblem(undefined); read(); }}>{copy.readAgain}</Button>
        : <Loading label={copy.reading} />
        : !counted.chats.length ? <p className="text-sm text-muted-foreground">{copy.none}</p>
          : <fieldset className="min-w-0">
            <legend className="text-control font-medium">{ending ? copy.to : copy.groups}</legend>
            <Rows>{counted.chats.map(chat => <li key={chat.chatId} className="py-0.5">
              <Choice disabled={chat.people === undefined} checked={chat.people !== undefined && !off.includes(chat.chatId)}
                detail={chat.people === undefined ? copy.unreadable : copy.people(chat.people)}
                onChange={event => setOff(old => event.target.checked ? old.filter(id => id !== chat.chatId) : [...old, chat.chatId])}>{chat.name}</Choice>
            </li>)}</Rows>
          </fieldset>}
      {problem && <Notice>{problem}</Notice>}
      {short && <Notice tone="warning">{copy.notEnough}</Notice>}
      {night && !!ticked.length && <p className="text-sm">{copy.night}</p>}
      <DialogFooter>
        <div className="me-auto text-sm tabular-nums text-muted-foreground" role="status">
          {bots.map(bot => <p key={bot.botId}>{counted!.bots.length > 1 && `${bot.name}: `}{copy.cost(bot.messages, bot.left)}</p>)}
        </div>
        {night ? <>
          <Button type="button" size="sm" variant="outline" disabled={!ready} busy={busy} onClick={() => submit(false)}>{copy.sendNow}</Button>
          <Button type="submit" size="sm" disabled={!ready} busy={busy}>{copy.sendAtEight}</Button>
        </> : <Button type="submit" size="sm" disabled={!ready} busy={busy}>{copy.send}</Button>}
      </DialogFooter>
    </form>
  </Dialog>;
}

/** What waits to go, and how long it can still be taken back. */
function Waiting({ sendAt, morning }: { sendAt: number; morning: boolean }) {
  const copy = useNoticeCopy();
  const { formatDate } = useI18n();
  const seconds = useSecondsLeft(sendAt);
  if (morning) return <>{copy.goes(formatDate(sendAt))}</>;
  // Longer than the time to take it back: LINE did not answer and is asked again.
  return <>{seconds > 15 ? copy.waitingForLine : sendAt <= Date.now() ? copy.sending : copy.sendsIn(seconds)}</>;
}

const outcomes = ["sent", "waiting", "failed", "limit", "unknown"] as const;
const bad = new Set<string>(["failed", "limit", "unknown"]);

function NoticeRow({ project, notice, focus, writeEnd }: { project: ProjectSummary; notice: LineNotice; focus: boolean; writeEnd: () => void }) {
  const copy = useNoticeCopy();
  const { formatDate } = useI18n();
  const { undo, retry } = useLineNoticeActions();
  const [busy, setBusy] = useState<string>();
  const running = useRef(false);
  const [shown, setShown] = useState<boolean>();
  const undoButton = useRef<HTMLButtonElement>(null);
  const now = useMinute();
  const waiting = notice.sendAt !== undefined;
  // The dialog that sent it closes first and would take focus back.
  useEffect(() => {
    if (!focus || !waiting) return;
    const timer = setTimeout(() => undoButton.current?.focus(), 100);
    return () => clearTimeout(timer);
  }, [focus, waiting]);
  const run = (key: string, work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(key);
    void work().catch(error => { toast.error(problemIn(copy, error).words); }).finally(() => {
      running.current = false;
      setBusy(undefined);
    });
  };
  const states = notice.chats.map(chat => chat.endState ?? chat.state);
  const summary = outcomes.map(state => {
    const count = states.filter(item => item === state).length;
    return count ? copy.summary[state](count) : "";
  }).filter(Boolean).join(" · ");
  const overdue = notice.kind === "problem" && notice.nextAt !== undefined && notice.nextAt < now
    && !waiting && notice.endedAt === undefined && !notice.followed && notice.canEnd;

  return <li data-notice={notice.noticeId} className="space-y-1 py-2">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{notice.text ?? copy.wordsGone}</p>
        <p className="text-xs text-muted-foreground">
          {formatDate(notice.sentAt ?? notice.createdAt)} · {copy.toGroups(notice.chats.length)}
          {notice.kind === "planned" && ` · ${copy.planned}`}{notice.endedAt !== undefined && ` · ${copy.ended}`}
        </p>
      </div>
      {waiting ? <Button ref={undoButton} type="button" size="sm" variant="outline" busy={busy === "undo"}
        onClick={() => run("undo", () => undo({ noticeId: notice.noticeId }))}>{notice.morning ? copy.dontSend : copy.undo}</Button>
        : notice.canEnd && <Button type="button" size="sm" variant="outline" onClick={writeEnd}>{copy.worksAgain}</Button>}
    </div>
    {overdue && <p className="text-xs font-medium text-tone-amber">{copy.overdue(formatDate(notice.nextAt!))}</p>}
    {waiting ? <p className="text-xs" role="status">{notice.ending && `${copy.worksAgain} · `}<Waiting sendAt={notice.sendAt!} morning={notice.morning} /></p>
      : <Disclosure title={<span className="text-xs">{summary}</span>} className="[&>summary]:min-h-control-sm" bodyClassName="pb-0"
        open={shown ?? states.some(state => bad.has(state))} onOpenChange={setShown}>
        <ul>{notice.chats.map(chat => {
          const state = chat.endState ?? chat.state;
          return <li key={chat.rowId} className="flex min-h-control-sm flex-wrap items-center gap-x-2 text-xs">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{chat.name}</span>
            <span className={bad.has(state) ? "text-tone-amber" : "text-muted-foreground"}>{copy.states[state]}</span>
            {chat.retry && <Button type="button" size="sm" variant="text" busy={busy === chat.rowId} aria-label={copy.tryAgainFor(chat.name)}
              onClick={() => run(chat.rowId, () => retry({ projectId: project._id, rowId: chat.rowId }))}>{copy.tryAgain}</Button>}
          </li>;
        })}</ul>
      </Disclosure>}
  </li>;
}

/** News for many groups on the Project's LINE page, with the last notices under it. */
export function LineNotices({ project, show }: { project: ProjectSummary; show?: string }) {
  const copy = useNoticeCopy();
  const data = useLineNotices(project._id);
  const [sheet, setSheet] = useState<{ noticeId?: LineNotice["noticeId"] }>();
  const [justSent, setJustSent] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const ready = !!data;
  useEffect(() => {
    if (!show || !ready) return;
    // After the dialog has placed its own focus.
    const timer = setTimeout(() => {
      section.current?.scrollIntoView();
      section.current?.querySelector(`[data-notice="${show}"]`)?.scrollIntoView({ block: "nearest" });
      section.current?.querySelector("button")?.focus({ preventScroll: true });
    }, 100);
    return () => clearTimeout(timer);
  }, [show, ready]);
  if (!data || (!data.on && !data.notices.length)) return null;
  // The list of bots above ends in a line, so this part draws none of its own.
  return <section ref={section} className="scroll-mt-16 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{copy.title}</h3>
      {data.on && <Button type="button" size="sm" disabled={!data.groups} onClick={() => setSheet({})}>{copy.write}</Button>}
    </div>
    {data.on && !data.groups && <p className="text-xs text-muted-foreground">{copy.noGroups}</p>}
    {!!data.notices.length && <Rows className="border-b-0">{data.notices.map(notice => <NoticeRow key={notice.noticeId} project={project} notice={notice}
      focus={justSent === notice.noticeId} writeEnd={() => setSheet({ noticeId: notice.noticeId })} />)}</Rows>}
    {sheet && <NoticeSheet project={project} noticeId={sheet.noticeId} close={() => setSheet(undefined)}
      sent={noticeId => { setSheet(undefined); setJustSent(noticeId); }} />}
  </section>;
}
