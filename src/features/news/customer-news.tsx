import { useLayoutEffect, useRef, useState } from "react";
import { ChevronRight, Megaphone, X } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Boundary } from "@/components/ui/boundary";
import { IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { useI18n } from "@/lib/i18n";
import { longDay } from "../../../shared/news";
import { shortDay } from "../../../shared/planned-day";
import { useMyNews, type News } from "./adapters/convex";
import { useSeeNews } from "./adapters/seen";
import { useCustomerNewsCopy } from "./customer-news-copy";

/** The words in the reader's language, or in the other when only that was written. */
function useWords() {
  const { language } = useI18n();
  return (words: { th?: string; en?: string }) => words[language] ?? words.en ?? words.th ?? "";
}

/** One piece of news: title, day, picture and text, with the older ones under it. */
function NewsDialog({ all, open, show, close }: { all: News[]; open: News; show: (news: News) => void; close: () => void }) {
  const copy = useCustomerNewsCopy();
  const words = useWords();
  const { language } = useI18n();
  const older = all.slice(all.findIndex(item => item.noticeId === open.noticeId) + 1);
  // One chosen from under another is read from its top.
  const article = useRef<HTMLElement>(null), shownId = useRef(open.noticeId);
  useLayoutEffect(() => {
    if (shownId.current === open.noticeId) return;
    shownId.current = open.noticeId;
    article.current?.scrollIntoView({ block: "start" });
    article.current?.focus({ preventScroll: true });
  }, [open.noticeId]);
  return <Dialog open onOpenChange={close} title={words(open.title)} mobileFullScreen>
    <article ref={article} tabIndex={-1} className="space-y-3 outline-none [overflow-wrap:anywhere]">
      <p className="text-sm text-muted-foreground">{open.startsOn === undefined ? shortDay(open.at, language) : copy.from(longDay(open.startsOn, language))}</p>
      {open.picture && <img src={open.picture.url} alt="" width={open.picture.width} height={open.picture.height} className="h-auto max-h-[50dvh] w-auto max-w-full rounded-md" />}
      <p className="whitespace-pre-wrap">{words(open.text)}</p>
      {open.ended && <p className="border-s-2 border-tone-emerald ps-2.5"><span className="block text-xs text-muted-foreground">{copy.ended}</span>{words(open.ended)}</p>}
    </article>
    {older.length > 0 && <div className="mt-5 border-t pt-2">
      <h3 className="text-sm font-semibold">{copy.older}</h3>
      <Links items={older} onOpen={show} />
    </div>}
  </Dialog>;
}

function Links({ items, onOpen }: { items: News[]; onOpen: (news: News) => void }) {
  const words = useWords();
  const { language } = useI18n();
  return <ul className="divide-y">{items.map(item => <li key={item.noticeId}>
    <button type="button" className="flex min-h-control w-full items-center gap-2 text-start text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={() => onOpen(item)}>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{words(item.title)}</span>
      <span className="shrink-0 text-xs font-normal text-muted-foreground">{shortDay(item.startsOn ?? item.at, language)}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  </li>)}</ul>;
}

/** Opening a piece of news reads it, so its line at the top leaves. */
function useOpenNews() {
  const see = useSeeNews();
  const [openId, setOpenId] = useState<Id<"lineNotices">>();
  const read = (noticeId: Id<"lineNotices">) => { void see({ noticeId }).catch(() => {}); };
  return { openId, read, close: () => setOpenId(undefined), show: (news: News) => { setOpenId(news.noticeId); if (news.fresh) read(news.noticeId); } };
}

function Line({ projectId }: { projectId: Id<"projects"> | undefined }) {
  const all = useMyNews(projectId);
  const copy = useCustomerNewsCopy();
  const words = useWords();
  const { openId, read, close, show } = useOpenNews();
  const fresh = all?.find(item => item.fresh);
  const open = all?.find(item => item.noticeId === openId);
  return <>
    {fresh && <div data-news-line className="flex items-center gap-1 border-b pb-1">
      <button type="button" className="flex min-h-control min-w-0 flex-1 items-center gap-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => show(fresh)}>
        <Megaphone aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{words(fresh.title)}</span>
      </button>
      <IconButton label={copy.close} onClick={() => read(fresh.noticeId)}><X aria-hidden /></IconButton>
    </div>}
    {open && <NewsDialog all={all!} open={open} show={show} close={close} />}
  </>;
}

function All({ projectId }: { projectId: Id<"projects"> | undefined }) {
  const all = useMyNews(projectId);
  const copy = useCustomerNewsCopy();
  const { openId, close, show } = useOpenNews();
  const open = all?.find(item => item.noticeId === openId);
  if (!all?.length) return null;
  return <>
    <Disclosure icon={<Megaphone aria-hidden />} title={`${copy.news} (${all.length})`} className="border-t px-1 pt-1">
      <Links items={all} onOpen={show} />
    </Disclosure>
    {open && <NewsDialog all={all} open={open} show={show} close={close} />}
  </>;
}

// A backend that is one release behind has no news to give, and the list stays usable.
/** One line at the top of the customer's list until the news has been read or closed. */
export const NewsLine = (props: { projectId: Id<"projects"> | undefined }) => <Boundary><Line {...props} /></Boundary>;
/** The news of the last 90 days, under the list. */
export const NewsList = (props: { projectId: Id<"projects"> | undefined }) => <Boundary><All {...props} /></Boundary>;
