import type { ReactNode } from "react";
import { Copy, Ellipsis, Mail } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BRANDS } from "../../../shared/page-templates/brands";
import { appLink, lineOnComputer } from "../../../shared/page-templates/client/apps";
import { usePageCopy } from "./page-copy";

const APP = "flex min-w-0 max-w-20 flex-1 flex-col items-center gap-1 rounded-lg py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ROUND = "grid size-12 place-items-center rounded-full border border-border [&_svg]:size-5";
const Brand = ({ name, className }: { name: keyof typeof BRANDS; className: string }) => <span className={cn(ROUND, "border-transparent text-white [&_svg]:size-6", className)}>
  <svg aria-hidden viewBox="0 0 24 24" fill="currentColor"><path d={BRANDS[name]} /></svg>
</span>;

/** Sends a link with an app the person chooses. The app opens with the link ready; nothing goes out from here. */
export function ShareApps({ url, name }: { url: string; name: string }) {
  const { t } = useI18n();
  const copy = usePageCopy();
  const text = `${name}\n${url}`, data = { title: name, url };
  // LINE on a phone opens its own app; on a computer it opens its website.
  const line = window.matchMedia("(hover: hover) and (pointer: fine)").matches ? lineOnComputer(url, name) : appLink.line(text);
  const link = (href: string, sign: ReactNode, label: string) => <a className={APP} href={href} target="_blank" rel="noopener noreferrer">{sign}{label}</a>;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("linkCopied"));
    } catch {
      toast.error(t("linkCopyFailed"));
    }
  }

  return <div role="group" aria-label={copy.sendTo} className="flex justify-center gap-1 pt-1">
    {link(line, <Brand name="line" className="bg-[#06c755]" />, "LINE")}
    {link(appLink.whatsapp(text), <Brand name="whatsapp" className="bg-[#25d366]" />, "WhatsApp")}
    {link(appLink.email(url, name), <span className={ROUND}><Mail aria-hidden /></span>, copy.email)}
    <button type="button" className={APP} onClick={() => void copyLink()}><span className={ROUND}><Copy aria-hidden /></span>{copy.copy}</button>
    {navigator.canShare?.(data) && <button type="button" className={APP} onClick={() => { void navigator.share(data).catch((error: Error) => { if (error.name !== "AbortError") void copyLink(); }); }}>
      <span className={ROUND}><Ellipsis aria-hidden /></span>{copy.more}
    </button>}
  </div>;
}
