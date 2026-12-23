import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, buttonVariants, IconButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import type { Ticket } from "@/lib/types";
import { Copy, ExternalLink, FileCode2, FolderOpen, Link2Off, Trash2, Upload, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { defaultPageEntry, isHiddenPagePath, isPageHtml, outsideLine, pageName } from "../../../shared/ticket-pages";
import { usePageCopy } from "@/features/pages/page-copy";
import { pageIcon } from "@/features/pages/page-icon";
import { SharePage } from "@/features/pages/share-page";
import { publishTicketPage, useTicketPages, type TicketPage } from "./adapters/pages";
import { publishPageSelection, type PageSelection } from "./page-publish";

type Selection = PageSelection & { requestId: string };

function formatSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A folder pick yields `folder/sub/file`; paths stay relative to the chosen folder. */
function selectionFrom(list: FileList, folder: boolean): Selection {
  const files = Array.from(list, blob => ({ blob, path: folder ? blob.webkitRelativePath.split("/").slice(1).join("/") : blob.name }))
    .filter(file => file.path && !isHiddenPagePath(file.path));
  return { files, entry: defaultPageEntry(files.map(file => file.path)) ?? "", requestId: crypto.randomUUID() };
}

/**
 * Hosted pages on one Ticket: publish an HTML file or folder, then open, copy or
 * revoke each link. Anyone with an active link can open the page.
 */
async function preparePageAssetLazy(file: File, type: Parameters<typeof import("@/lib/optimize-image").preparePageAsset>[1]) {
  return (await import("@/lib/optimize-image")).preparePageAsset(file, type);
}

export function TicketPages({ ticket, staff, onOpenPage, onPublished, onPublishingChange }: {
  ticket: Ticket; staff: boolean;
  /** Shows a template page over the Ticket. */
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  onPublished?: (pageId: Id<"ticketPages">) => void;
  onPublishingChange?: (active: boolean) => void;
}) {
  const { t, language, formatDate } = useI18n();
  const canPublish = staff && ticket.lifecycle === "active";
  const { pages, target, revoke, accessToken } = useTicketPages(ticket._id, canPublish, !onPublished);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<TicketPage | null>(null);
  const entryId = useId();
  const nameOf = (page: TicketPage) => page.title === undefined ? page.entryPath : pageName(page.title, language);
  const htmlPaths = selection?.files.map(file => file.path).filter(isPageHtml) ?? [];

  function choose(list: FileList | null, folder: boolean) {
    setError("");
    setSelection(list?.length ? selectionFrom(list, folder) : null);
  }

  async function publish() {
    if (!canPublish || !selection || !target) return;
    if (!accessToken) { setError(localizeError(new Error("SESSION_EXPIRED"), t)); return; }
    setError("");
    setPublishing(true);
    onPublishingChange?.(true);
    let published: { url: string; pageId: Id<"ticketPages"> } | null = null;
    try {
      // The request id and image policy stay with this selection, so a retry
      // resends the same bytes and never publishes twice.
      published = await publishPageSelection(selection, {
        prepare: preparePageAssetLazy,
        onPolicy: policy => setSelection(current => current?.requestId === selection.requestId ? { ...current, policy } : current),
        send: (entry, files, prepared) => publishTicketPage(target.siteUrl, accessToken, {
          ticket: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), requestId: selection.requestId, entry, files, prepared,
        }),
      });
    } catch (failed) {
      setError(localizeError(failed, t));
    }
    if (published) {
      setSelection(null);
      onPublished?.(published.pageId);
      const publishedUrl = published.url;
      toast.success(t("pagePublished"), { action: { label: t("copyLink"), onClick: () => void copy(publishedUrl) } });
    }
    setPublishing(false);
    onPublishingChange?.(false);
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("linkCopied"));
    } catch {
      toast.error(t("linkCopyFailed"));
    }
  }

  async function confirmRevoke(page: TicketPage) {
    const done = t(page.template ? "pageRemoved" : "linkRevoked");
    try {
      await revoke({ pageId: page._id });
      toast.success(done);
    } catch (failed) {
      setError(localizeError(failed, t));
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm leading-5 text-muted-foreground">{t(staff ? "pagesHint" : "customerPagesHint")}</p>

      {pages?.length ? (
        <ul className="divide-y">
          {pages.map(page => page.template ? <TemplateRow key={page._id} page={page} name={nameOf(page)} onOpen={onOpenPage && ticket.lifecycle === "active" ? () => onOpenPage(page._id) : undefined}
            onRemove={canPublish ? () => setRevoking(page) : undefined} onCopy={linkOf(page) ? () => void copy(linkOf(page)!) : undefined}
            share={canPublish && <SharePage ticketId={ticket._id} page={page} name={nameOf(page)} hasCustomer={Boolean(ticket.hasCustomerOwner)} />} /> : (
            <li key={page._id} className="space-y-2 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-mono text-sm font-medium" title={page.entryPath}>{page.entryPath}</p>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t("pageMeta", { count: page.fileCount, size: formatSize(page.totalBytes), date: formatDate(page.publishedAt) })}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={page.url} target="_blank" rel="noopener noreferrer" aria-label={t("openPageNamed", { name: page.entryPath })}
                  className={buttonVariants({ variant: "outline", size: "sm" })}>
                  <ExternalLink /> {t("openPage")}
                </a>
                <Button type="button" variant="outline" size="sm" aria-label={t("copyLinkNamed", { name: page.entryPath })} onClick={() => { if (page.url) void copy(page.url); }}>
                  <Copy /> {t("copyLink")}
                </Button>
                <Button type="button" variant="outline" size="sm" className="text-destructive hover:text-destructive"
                  aria-label={t("revokeLinkNamed", { name: page.entryPath })} onClick={() => setRevoking(page)}>
                  <Link2Off /> {t("revokeLink")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : pages ? <EmptyState icon={FileCode2} title={t("pagesEmpty")} /> : null}

      {canPublish ? (
        <div className="space-y-3">
          {selection ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm">{t("pageSelection", { count: selection.files.length, size: formatSize(selection.files.reduce((sum, file) => sum + file.blob.size, 0)) })}</p>
                <Button type="button" variant="ghost" size="sm" disabled={publishing} aria-label={t("clearPageSelection")} onClick={() => { setSelection(null); setError(""); }}>
                  <X />
                </Button>
              </div>
              {htmlPaths.length > 1 || !selection.entry ? (
                <Field id={entryId} label={t("pageEntry")}>
                  <Select className="font-mono" value={selection.entry} disabled={publishing}
                    onChange={event => setSelection({ ...selection, entry: event.target.value })}>
                    <option value="" disabled>{t("pageEntryChoose")}</option>
                    {htmlPaths.map(path => <option key={path} value={path}>{path}</option>)}
                  </Select>
                </Field>
              ) : selection.entry ? <p className="truncate font-mono text-sm text-muted-foreground">{selection.entry}</p> : null}
              <Button busy={publishing} type="button" disabled={!selection.entry || !target} onClick={() => void publish()}>
                <Upload /> {publishing ? t("pagePublishing") : t("publishPage")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <label className={buttonVariants({ variant: "outline", size: "sm" }) + " cursor-pointer"}>
                <FileCode2 /> {t("chooseHtmlFile")}
                <input type="file" accept=".html,.htm,text/html" className="sr-only" aria-label={t("chooseHtmlFile")}
                  onChange={event => { choose(event.target.files, false); event.target.value = ""; }} />
              </label>
              <label className={buttonVariants({ variant: "outline", size: "sm" }) + " cursor-pointer"}>
                <FolderOpen /> {t("choosePageFolder")}
                <input type="file" className="sr-only" aria-label={t("choosePageFolder")} {...{ webkitdirectory: "" }}
                  onChange={event => { choose(event.target.files, true); event.target.value = ""; }} />
              </label>
            </div>
          )}
        </div>
      ) : null}

      {error ? <Notice>{error}</Notice> : null}

      <AlertDialog
        open={revoking !== null}
        onOpenChange={open => { if (!open) setRevoking(null); }}
        title={t(revoking?.template ? "removePage" : "revokeLink")}
        description={t(revoking?.template ? "removePageConfirm" : "revokeLinkConfirm", { name: revoking ? nameOf(revoking) : "" })}
        confirmLabel={t(revoking?.template ? "removePage" : "revokeLink")}
        onConfirm={() => { if (revoking) void confirmRevoke(revoking); }}
      />
    </div>
  );
}

/** What "Copy link" gives: an address for everyone, or the place where the customer finds the page after signing in. */
const linkOf = (page: TicketPage) => page.url ? outsideLine(page.url) : page.customerUrl;

/** A page made from a template: its name, who can open it, and what to do with it. */
function TemplateRow({ page, name, share, onOpen, onCopy, onRemove }: { page: TicketPage; name: string; share: ReactNode; onOpen?: () => void; onCopy?: () => void; onRemove?: () => void }) {
  const { t, formatDate } = useI18n();
  const copy = usePageCopy();
  const Icon = pageIcon(page.template);
  // A customer sees only what they can open, so nothing needs to be said about that.
  const who = !share ? "" : page.audience === "staff" ? t("pageStaffOnly") : copy.state[page.audience ?? "link"];
  return <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2.5">
    <Icon aria-hidden className="size-5 shrink-0 text-primary" />
    <div className="min-w-0 flex-1 basis-40 ps-0.5">
      <p className="break-words text-sm font-medium leading-5">{name}</p>
      <p className="text-xs leading-5 text-muted-foreground">{who && <><span className={page.audience === "staff" ? undefined : "font-medium text-foreground"}>{who}</span> · </>}{formatDate(page.publishedAt)}</p>
    </div>
    <div className="ms-auto flex flex-wrap items-center gap-2">
      {onOpen && <Button type="button" variant="outline" size="sm" aria-label={t("openPageNamed", { name })} onClick={onOpen}>{t("openPage")}</Button>}
      {share}
      {onCopy && <IconButton size="sm" className="text-muted-foreground" label={t("copyLinkNamed", { name })} onClick={onCopy}><Copy /></IconButton>}
      {onRemove && <IconButton size="sm" className="text-muted-foreground" label={t("removePageNamed", { name })} onClick={onRemove}><Trash2 /></IconButton>}
    </div>
  </li>;
}
