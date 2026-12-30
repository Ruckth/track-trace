import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { bangkokClock, lineTexts, nightNear, type LineLocale } from "../../../shared/line-messages";
import { isoDay, readIsoDay } from "../../../shared/planned-day";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Rows, Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { useSecondsLeft } from "@/lib/held-action";
import { useI18n } from "@/lib/i18n";
import { useConfirm } from "@/components/ui/confirm";
import { useCustomers } from "@/features/customers/adapters/customers";
import { useVersionCopy } from "@/features/news/version-copy";
import { chatCopy } from "@/features/tickets/chat-copy";
import type { ProjectSummary } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { useLineNoticeActions, useLineNotices, type LineNotice, type NoticeCount } from "./adapters/convex";
import { useNoticeCopy, type NoticeCopy } from "./notice-copy";
import { noticeReady, noticeWhere } from "./notice-where";

const CustomerPicker = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.CustomerPicker })));

const problemIn = (copy: NoticeCopy, error: unknown) => {
  const code = error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
  return { code, words: (code && copy.errors[code]) || copy.failedChange };
};

/** What news starts with when it comes from somewhere, such as a version's fixes. */
export type NewsDraft = { title: Record<LineLocale, string>; text: Record<LineLocale, string>; day?: number };

/** Write once, to the app, to the ticked groups or both, or tell them it works again. */
function NoticeSheet({ project, ending: ended, on, reachable, pictures, appFirst, draft, close, sent }: {
  project: ProjectSummary; ending?: LineNotice; on: boolean; reachable: boolean; pictures: boolean;
  /** Opened where news is at home, so the app is ticked. */
  appFirst: boolean;
  draft?: NewsDraft; close: () => void; sent: (noticeId: LineNotice["noticeId"]) => void;
}) {
  const copy = useNoticeCopy();
  const { language } = useI18n();
  const { count, send, end } = useLineNoticeActions();
  const noticeId = ended?.noticeId;
  const ending = ended !== undefined;
  // News that only the app has asks LINE nothing.
  const [start] = useState(() => noticeWhere(ended, { on, reachable }, appFirst));
  const [toApp, setToApp] = useState(start.toApp);
  const [toLine, setToLine] = useState(start.toLine);
  const [chosen, setChosen] = useState(false);
  const [audience, setAudience] = useState<{ businessId: Id<"businesses">; name: string }[]>([]);
  const customers = useCustomers(!ending && toApp && chosen ? project._id : undefined)?.customers;
  const [title, setTitle] = useState<Record<LineLocale, string>>(draft?.title ?? { th: "", en: "" });
  const [day, setDay] = useState(draft?.day === undefined ? "" : isoDay(draft.day));
  const [picture, setPicture] = useState<{ bytes: ArrayBuffer; url: string }>();
  const [badPicture, setBadPicture] = useState(false);
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url); }, [picture]);
  /** Which choice of picture is still being made smaller. Send waits for it. */
  const choosing = useRef(0);
  const [preparing, setPreparing] = useState(false);
  const [counted, setCounted] = useState<NoticeCount>();
  const [problem, setProblem] = useState<string>();
  const [off, setOff] = useState<string[]>([]);
  const [kind, setKind] = useState<"problem" | "planned">(draft ? "planned" : "problem");
  const [text, setText] = useState<Record<LineLocale, string>>(ending
    ? { th: lineTexts.th.worksAgain, en: lineTexts.en.worksAgain } : draft?.text ?? { th: "", en: "" });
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
    if (!toLine || asked.current) return;
    asked.current = true;
    read();
  }, [toLine, read]);

  const ticked = (toLine ? counted?.chats.filter(chat => chat.people !== undefined && !off.includes(chat.chatId)) : undefined) ?? [];
  // The app reads either language. Before the groups are known, or with none ticked, both stay open.
  const needed = (["th", "en"] as const).filter(locale => toApp || !ticked.length || ticked.some(chat => chat.locale === locale));
  const bots = counted?.bots.map(bot => {
    const mine = ticked.filter(chat => chat.botId === bot.botId);
    return { ...bot, name: mine[0]?.botName, messages: mine.reduce((total, chat) => total + chat.people!, 0) };
  }).filter(bot => bot.messages) ?? [];
  const short = toLine && bots.some(bot => bot.left !== undefined && bot.messages > bot.left);
  const missing = (locale: LineLocale) => (toApp || ticked.some(chat => chat.locale === locale)) && !text[locale].trim();
  const untitled = (locale: LineLocale) => !ending && toApp && !title[locale].trim();
  const nobody = !ending && toApp && chosen && !audience.length;

  async function choosePicture(file: File | undefined) {
    setBadPicture(false);
    const choice = ++choosing.current;
    setPreparing(Boolean(file));
    if (!file) return;
    try {
      const bytes = await chatCopy(file);
      if (choice === choosing.current) setPicture({ bytes, url: URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })) });
    } catch { if (choice === choosing.current) setBadPicture(true); }
    if (choice === choosing.current) setPreparing(false);
  }

  function submit(morning: boolean) {
    if (sending.current) return;
    setTried(true);
    setProblem(undefined);
    if (needed.some(missing) || needed.some(untitled) || nobody) return;
    sending.current = true;
    setBusy(true);
    const chats = ticked.map(({ chatId, joinedAt }) => ({ chatId, joinedAt }));
    const words = { textTh: needed.includes("th") ? text.th : undefined, textEn: needed.includes("en") ? text.en : undefined };
    const nextAt = kind === "problem" && next && chats.length ? bangkokClock(next, Date.now()) : undefined;
    const news = {
      titleTh: title.th.trim() || undefined, titleEn: title.en.trim() || undefined, startsOn: day ? readIsoDay(day) : undefined, image: picture?.bytes,
      ...(toApp ? { app: true, audience: chosen ? audience.map(item => item.businessId) : undefined } : {}),
    };
    const going = noticeId ? end({ projectId: project._id, noticeId, chats, morning, ...words }).then(() => noticeId)
      : send({ projectId: project._id, kind, chats, morning, requestId, nextAt, ...words, ...news });
    void going.then(sent, error => {
      const { code, words } = problemIn(copy, error);
      setProblem(words);
      // What LINE or the chats say has changed, so it is read again.
      if (code === "LINE_NOTICE_GROUPS_FIRST" || code === "LINE_CHAT_STATE_CHANGED" || code === "LINE_NOTICE_GROUP_UNREADABLE" || code === "LINE_NOTICE_LIMIT") read();
      sending.current = false;
      setBusy(false);
    });
  }
  // Groups that were ticked for must all be there, and the night is theirs alone.
  const ready = !preparing && noticeReady({ ending, toApp, toLine, ticked: ticked.length, short, noGroups: counted?.chats.length === 0 });
  const atNight = night && ticked.length > 0;

  // It stays open while it sends, so the words and what went wrong are not lost.
  return <Dialog open onOpenChange={close} dismissible={!busy} title={ending ? copy.worksAgain : appFirst ? copy.writeNews : copy.write}>
    <form className="grid gap-3" onSubmit={(event: FormEvent) => { event.preventDefault(); if (ready) submit(atNight); }}>
      {!ending && reachable && <fieldset className="flex min-w-0 flex-wrap gap-x-4">
        <legend className="text-control font-medium">{copy.where}</legend>
        <Choice checked={toApp} onChange={event => setToApp(event.target.checked)}>{copy.toApp}</Choice>
        <Choice checked={toLine} onChange={event => setToLine(event.target.checked)}>{copy.toLine}</Choice>
      </fieldset>}
      {!toApp && !toLine && <p className="text-xs text-muted-foreground">{copy.pickWhere}</p>}
      {!ending && toApp && <div className="space-y-1">
        <p aria-hidden className="text-control font-medium">{copy.who}</p>
        <Segmented label={copy.who} value={chosen ? "chosen" : "all"} onChange={value => setChosen(value === "chosen")}
          options={[{ value: "all", label: copy.everybody }, { value: "chosen", label: copy.chosen }]} />
        {chosen && (!customers ? <Loading label={copy.reading} /> : !customers.length ? <p className="text-sm text-muted-foreground">{copy.noCustomers}</p> : <>
          <Suspense fallback={<div className="h-control" />}>
            <CustomerPicker projectId={project._id} customers={customers.filter(row => !audience.some(item => item.businessId === row.businessId))} value={null} mayAdd={false} label={copy.who} labelHidden
              onChange={picked => { const businessId = picked?.businessId; if (businessId) setAudience(old => old.some(item => item.businessId === businessId) ? old : [...old, { businessId, name: picked.name }]); }} />
          </Suspense>
          {!!audience.length && <Rows className="border-b-0">{audience.map(item => <li key={item.businessId} className="flex items-center gap-2 py-0.5">
            <p className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{item.name}
              {customers.some(row => row.businessId === item.businessId && !row.people.length) && <span className="block text-xs text-muted-foreground">{copy.nobodyReads}</span>}</p>
            <Button type="button" size="sm" variant="text" aria-label={copy.removeCustomer(item.name)} onClick={() => setAudience(old => old.filter(other => other !== item))}>{copy.remove}</Button>
          </li>)}</Rows>}
          <p role="status" className="text-xs tabular-nums text-muted-foreground">{!!audience.length && copy.chosenCount(audience.length)}</p>
        </>)}
        {tried && nobody && <Notice>{copy.needsChosen}</Notice>}
      </div>}
      {!ending && <Segmented label={copy.kind} value={kind} onChange={setKind}
        options={[{ value: "problem", label: copy.problem }, { value: "planned", label: copy.planned }]} />}
      {!ending && needed.map(locale => <Field key={`title-${locale}`} label={locale === "th" ? copy.titleTh : copy.titleEn} hint={toApp ? undefined : copy.optional}
        error={tried && untitled(locale) ? copy.needsTitle : undefined}>
        <Input lang={locale} maxLength={100} autoComplete="off" value={title[locale]} onChange={event => setTitle(old => ({ ...old, [locale]: event.target.value }))} />
      </Field>)}
      {needed.map(locale => <Field key={locale} label={locale === "th" ? copy.textTh : copy.textEn}
        error={tried && missing(locale) ? locale === "th" ? copy.needsTh : copy.needsEn : undefined}>
        <Textarea grow lang={locale} maxLength={1_000} value={text[locale]} onChange={event => setText(old => ({ ...old, [locale]: event.target.value }))} />
      </Field>)}
      {!ending && <Field label={copy.startsOn}><Input type="date" className="w-44" value={day} onChange={event => setDay(event.target.value)} /></Field>}
      {!ending && pictures && <Field label={copy.picture} error={badPicture ? copy.badPicture : undefined}>
        {picture ? <div className="flex flex-wrap items-end gap-2">
          <img src={picture.url} alt="" className="max-h-32 max-w-full rounded-md" />
          <Button type="button" size="sm" variant="outline" onClick={() => setPicture(undefined)}>{copy.removePicture}</Button>
        </div> : <Input type="file" accept="image/*" onChange={event => void choosePicture(event.target.files?.[0])} />}
      </Field>}
      {!ending && kind === "problem" && toLine && <Field label={copy.nextAt} hint={next ? copy.alsoReads(lineTexts[language].nextNews(next)) : undefined}>
        <Input type="time" className="w-36" value={next} onChange={event => setNext(event.target.value)} />
      </Field>}
      {!toLine ? null : !counted ? problem ? <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => { setProblem(undefined); read(); }}>{copy.readAgain}</Button>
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
      {short && <Notice tone="warning">{copy.notEnough}{ending && toApp && ` ${copy.appStill}`}</Notice>}
      {atNight && <p className="text-sm">{copy.night}</p>}
      <DialogFooter>
        <div className="me-auto text-sm tabular-nums text-muted-foreground" role="status">
          {bots.map(bot => <p key={bot.botId}>{counted!.bots.length > 1 && `${bot.name}: `}{copy.cost(bot.messages, bot.left)}</p>)}
        </div>
        {atNight ? <>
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
  const { undo, retry, takeBack } = useLineNoticeActions();
  const [busy, setBusy] = useState<string>();
  const running = useRef(false);
  const [shown, setShown] = useState<boolean>();
  const { ask, prompt } = useConfirm();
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
    {prompt}
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        {notice.title && <p className="text-sm font-medium [overflow-wrap:anywhere]">{notice.title}</p>}
        <p className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{notice.text ?? copy.wordsGone}</p>
        <p className="text-xs text-muted-foreground">
          {formatDate(notice.sentAt ?? notice.createdAt)} · {notice.app && !notice.chats.length ? copy.appOnly : copy.toGroups(notice.chats.length)}
          {notice.inApp && !!notice.chats.length && ` · ${copy.inApp}`}{notice.takenBack && ` · ${copy.takenBack}`}
          {notice.kind === "planned" && ` · ${copy.planned}`}{notice.endedAt !== undefined && ` · ${copy.ended}`}
        </p>
      </div>
      {waiting ? <Button ref={undoButton} type="button" size="sm" variant="outline" busy={busy === "undo"}
        onClick={() => run("undo", () => undo({ noticeId: notice.noticeId }))}>{notice.morning ? copy.dontSend : copy.undo}</Button>
        : notice.canEnd && <Button type="button" size="sm" variant="outline" onClick={writeEnd}>{copy.worksAgain}</Button>}
    </div>
    {overdue && <p className="text-xs font-medium text-tone-amber">{copy.overdue(formatDate(notice.nextAt!))}</p>}
    {notice.inApp && !waiting && <Button type="button" size="sm" variant="text" busy={busy === "takeBack"}
      onClick={() => void ask({ title: copy.takeBackTitle, description: copy.takeBackBody, confirmLabel: copy.takeBack, confirmVariant: "destructive" })
        .then(yes => { if (yes) run("takeBack", () => takeBack({ noticeId: notice.noticeId })); })}>{copy.takeBack}</Button>}
    {waiting ? <p className="text-xs" role="status">{notice.ending && `${copy.worksAgain} · `}<Waiting sendAt={notice.sendAt!} morning={notice.morning} /></p>
      : !!notice.chats.length && <Disclosure title={<span className="text-xs">{summary}</span>} className="[&>summary]:min-h-control-sm" bodyClassName="pb-0"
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

/** How many pieces of news are listed before the older ones are asked for. */
const LISTED = 8;

/**
 * News for many groups and the customer app, with the last of it under the button.
 * It stands on the Project's LINE page, and with `page` on the News page, where no LINE is needed.
 */
export function LineNotices({ project, show, page = false, draft, onDraftUsed }: {
  project: ProjectSummary; show?: string; page?: boolean;
  /** Opens the form with these words in it. */
  draft?: NewsDraft; onDraftUsed?: () => void;
}) {
  const copy = useNoticeCopy();
  const words = useVersionCopy();
  const data = useLineNotices(project._id);
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState<{ ending?: LineNotice }>();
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
  if (!data) return page ? <Loading /> : null;
  if (!page && !data.on && !data.notices.length) return null;
  const reachable = data.on && data.groups > 0;
  const open = sheet ?? (draft ? {} : undefined);
  const shut = () => { setSheet(undefined); onDraftUsed?.(); };
  // Older news stays listed while the app shows it. It is folded away, unless an alert leads to one of those.
  const folded = !all && data.notices.length > LISTED && !data.notices.slice(LISTED).some(notice => notice.noticeId === show);
  return <Section as="section" ref={section} className="scroll-mt-16 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{page ? copy.newsTitle : copy.title}</h3>
      {page ? <Button type="button" size="sm" onClick={() => setSheet({})}>{copy.writeNews}</Button>
        : data.on && <Button type="button" size="sm" disabled={!data.groups} onClick={() => setSheet({})}>{copy.write}</Button>}
    </div>
    {!page && data.on && !data.groups && <p className="text-xs text-muted-foreground">{copy.noGroups}</p>}
    {!!data.notices.length && <Rows className="border-b-0">{(folded ? data.notices.slice(0, LISTED) : data.notices).map(notice => <NoticeRow key={notice.noticeId} project={project} notice={notice}
      focus={justSent === notice.noticeId} writeEnd={() => setSheet({ ending: notice })} />)}</Rows>}
    {folded && <Button type="button" size="sm" variant="text" onClick={() => setAll(true)}>{words.more}</Button>}
    {open && <NoticeSheet project={project} ending={open.ending} on={data.on} reachable={reachable} pictures={data.pictures} appFirst={page}
      draft={open.ending ? undefined : draft} close={shut} sent={noticeId => { shut(); setJustSent(noticeId); }} />}
  </Section>;
}
