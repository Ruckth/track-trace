import { ExternalLink, FileCode2, Link2 } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button, buttonVariants } from "@/components/ui/button";
import { pageIcon } from "@/features/pages/page-icon";
import { AskState } from "@/features/questions/ask-message";
import { useQuestionCopy } from "@/features/questions/question-copy";
import { useI18n } from "@/lib/i18n";
import { pageName } from "../../../../shared/ticket-pages";
import type { TicketMessage as Message } from "../adapters/conversation";

/** A template page the team shared: what it is called, how it looks, and one large button. */
export function SharedPageLink({ link, ask, onOpen, onAnswer }: { link: Extract<NonNullable<Message["link"]>, { kind: "page" }>; ask?: Message["ask"]; onOpen?: (pageId: Id<"ticketPages">) => void; onAnswer?: (askId: string) => void }) {
  const { t, language } = useI18n();
  const name = pageName(link.title, language), Icon = pageIcon(link.template), questionCopy = useQuestionCopy();
  return <div className="flex min-w-0 items-center gap-3 py-1">
    {link.preview ? <img src={link.preview} alt="" width={56} height={56} className="size-14 shrink-0 rounded-md border object-cover" />
      : <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-md border text-primary"><Icon className="size-6" /></span>}
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium leading-5 [overflow-wrap:anywhere]">{name}</p>
      {ask && <AskState ask={ask} />}
    </div>
    {ask?.state === "open" && onAnswer ? <Button type="button" className="shrink-0" onClick={() => onAnswer(ask.id)}>{questionCopy.open}</Button>
      : onOpen && <Button type="button" className="shrink-0" aria-label={t("openPageNamed", { name })} onClick={() => onOpen(link.pageId)}>{t("openPage")}</Button>}
  </div>;
}

export function MessageLink({ link, onQuote }: { link: NonNullable<Message["link"]>; onQuote?: () => void }) {
  const { t, language } = useI18n();
  const hosted = link.kind === "page";
  const external = link.kind === "external" ? new URL(link.url) : undefined;
  const title = external?.hostname || (link.kind === "page" && pageName(link.title, language)) || t("threadHostedPage");
  return <div className="min-w-0 py-1">
    <div className="flex min-w-0 items-start gap-2">
      {hosted ? <FileCode2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> : <Link2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{title}</p>
        <p className="text-xs text-muted-foreground">{t(hosted ? "threadHostedPage" : "threadExternalLink")}</p>
        {external && external.pathname !== "/" && <p className="truncate text-xs text-muted-foreground" title={external.pathname}>{external.pathname}</p>}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-1">
      {link.url ? <a className={buttonVariants({ variant: "ghost", size: "sm" }) + " min-h-control max-w-full"}
        href={link.url} target="_blank" rel="noopener noreferrer"
        aria-label={t(hosted ? "openPageNamed" : "threadOpenLinkNamed", { name: title })}>
        {t(hosted ? "openPage" : "threadOpenLink")}<ExternalLink aria-hidden />
      </a> : <p className="py-2 text-xs text-muted-foreground">{t("threadPageUnavailable")}</p>}
      {hosted && link.url && onQuote && <Button type="button" variant="ghost" size="sm" onClick={onQuote} aria-label={t("threadQuoteLinkNamed", { name: title })}>{t("threadQuoteLink")}</Button>}
    </div>
  </div>;
}
