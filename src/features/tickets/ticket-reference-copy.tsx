import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";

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
  const s = useStaffCopy();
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
  return <span className="inline-flex min-w-0 flex-col gap-1">
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <button type="button" className="inline-flex min-h-control min-w-control-sm items-center justify-center gap-1.5 rounded-md px-1 font-mono text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${t("copy")} ${reference}`} onClick={async () => {
        setCopied(false);
        try { await navigator.clipboard.writeText(reference); setManual(false); setCopied(true); }
        catch {
          if (manual) { field.current?.focus(); field.current?.select(); }
          setManual(true);
        }
      }}>{!iconOnly && reference}{copied ? <Check aria-hidden className="size-3.5 text-primary" /> : <Copy aria-hidden className="size-3.5" />}</button>
      <span role="status" className="text-xs font-medium text-primary">{copied ? t("ticketCopied") : ""}</span>
    </span>
    {manual && <span className="flex flex-col gap-1">
      <label className="sr-only" htmlFor="ticket-reference-manual">{t("ticketReference")}</label>
      <input id="ticket-reference-manual" ref={field} readOnly value={reference} aria-describedby="ticket-reference-manual-hint"
        className="aurora-control min-h-control w-40 rounded-md px-2 font-mono text-sm" onFocus={event => event.currentTarget.select()} />
      <span id="ticket-reference-manual-hint" role="status" className="max-w-xs text-xs text-muted-foreground">{touch ? s.copyManualTouch : s.copyManual(shortcut)}</span>
    </span>}
  </span>;
}
