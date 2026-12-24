import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { useI18n } from "@/lib/i18n";
import { placeHash, readPageMessage, type PageShow } from "../../../shared/page-messages";
import { PAGE_ALLOW, TEMPLATE_SANDBOX } from "../../../shared/ticket-pages";
import { loadPlace, savePlace } from "./page-place";

/** The page in its locked frame. It says where the reader is; the app remembers it and gives it back next time. */
export function PageFrame({ pageId, url, title, step, show, onRenew }: {
  pageId: Id<"ticketPages">; url: string; title: string; /** The step a link names. */ step?: string; /** What a plan shows, when the app asks its questions. */ show?: PageShow; /** Gives the address more time. */ onRenew: () => Promise<unknown>;
}) {
  const { language } = useI18n();
  const frame = useRef<HTMLIFrameElement>(null);
  // Read once: a new `src` would load the page again under the reader's hands.
  const [begin] = useState(() => {
    const saved = loadPlace(pageId);
    return placeHash({ step: step === undefined ? saved.step : Number(step), language: saved.language ?? language, theme: document.documentElement.classList.contains("dark") ? "dark" : "light" });
  });
  const told = JSON.stringify(show);
  const tell = useEffectEvent(() => { if (told) frame.current?.contentWindow?.postMessage(JSON.parse(told), "*"); });
  useEffect(() => { tell(); }, [told]);
  const onMessage = useEffectEvent((event: MessageEvent) => {
    const page = frame.current?.contentWindow, message = event.source === page ? readPageMessage(event.data) : undefined;
    if (!page || !message) return;
    // Somebody who reached the end starts at the beginning again.
    if (message.step !== undefined) savePlace(pageId, { step: message.step === message.steps ? undefined : message.step });
    if (message.language !== undefined) savePlace(pageId, { language: message.language });
    // The frame has no origin of its own, so there is nothing else to name here. The message says nothing private.
    if (message.ready) tell();
    if (message.renew) void onRenew().then(() => page.postMessage({ page: 1, renew: true }, "*"));
  });
  useEffect(() => {
    const listen = (event: MessageEvent) => onMessage(event);
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);
  return <iframe ref={frame} title={title} src={url + begin} sandbox={TEMPLATE_SANDBOX} allow={PAGE_ALLOW} referrerPolicy="no-referrer" className="block min-h-0 w-full flex-1 border-0" />;
}
