import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Surface } from "@/components/ui/surface";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useReferenceCopy } from "./reference-copy";

/**
 * The reference with its Copy action. A successful copy is confirmed beside the reference; when clipboard
 * writes fail, the full reference is shown selected for a manual copy.
 */
export function TicketReferenceCopy({ reference, iconOnly = false }: {
  reference: string;
  /** Where the reference is already written beside it. */
  iconOnly?: boolean;
}) {
  const { t } = useI18n();
  const s = useReferenceCopy();
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!manual) return;
    field.current?.focus();
    field.current?.select();
  }, [manual]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 3000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const shortcut = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘C" : "Ctrl+C";
  const fallback = manual && <>
    <label className="sr-only" htmlFor="ticket-reference-manual">{t("ticketReference")}</label>
    <input id="ticket-reference-manual" ref={field} readOnly value={reference} aria-describedby="ticket-reference-manual-hint"
      className="aurora-control min-h-control w-40 rounded-md px-2 font-mono text-sm" onFocus={event => event.currentTarget.select()} />
    <span id="ticket-reference-manual-hint" role="status" className="max-w-xs text-xs text-muted-foreground">{touch ? s.copyManualTouch : s.copyManual(shortcut)}</span>
  </>;
  return <div className="relative inline-flex min-w-0 flex-col gap-1">
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <button type="button" className="inline-flex min-h-control min-w-control-sm items-center justify-center gap-1.5 rounded-md px-1 font-mono text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t("copy")} ${reference}`} onClick={async () => {
        setCopied(false);
        try { await navigator.clipboard.writeText(reference); setManual(false); setCopied(true); }
        catch {
          if (manual) { field.current?.focus(); field.current?.select(); }
          setManual(true);
        }
      }}>{!iconOnly && reference}{copied ? <Check aria-hidden className="size-3.5 text-primary" /> : <Copy aria-hidden className="size-3.5" />}</button>
      {/* Beside an icon the tick is enough to see; the words would push the header apart. */}
      <span role="status" className={cn("text-xs font-medium text-primary", iconOnly && "sr-only")}>{copied ? t("ticketCopied") : ""}</span>
    </span>
    {fallback && (iconOnly ? <Surface className="absolute end-0 top-full z-10 flex flex-col gap-1 bg-card">{fallback}</Surface>
      : <span className="flex flex-col gap-1">{fallback}</span>)}
  </div>;
}
