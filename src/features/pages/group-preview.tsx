import { useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Choice } from "@/components/ui/choice";
import { useCopy } from "@/lib/i18n";
import { useGroupPreview } from "./adapters/group-preview";

const en = {
  reads: (chat: string) => `In LINE, ${chat} reads:`,
  price: "“We have a price for you” and Open. No amount, picture or word of the page.",
  questions: "Its questions and an Answer button. No picture.",
  page: (name: string) => `“${name}” and Open.`,
  withPictures: "With these pictures", making: "Getting the pictures ready…", slow: "No pictures yet. If they are not ready, it goes without them.",
};
const th: typeof en = {
  reads: chat => `${chat} จะเห็นใน LINE:`,
  price: "“มีราคาให้คุณดูแล้ว” กับปุ่มเปิดดู ไม่มีราคา รูป หรือข้อความในหน้า",
  questions: "คำถามของหน้านี้กับปุ่มตอบ ไม่มีรูป",
  page: name => `“${name}” กับปุ่มเปิดดู`,
  withPictures: "ส่งรูปเหล่านี้ด้วย", making: "กำลังเตรียมรูป…", slow: "ยังไม่มีรูป ถ้ารูปไม่พร้อม จะส่งโดยไม่มีรูป",
};
/** After this long without any, the copies may not come. */
const SLOW_MS = 15_000;
const words = { en, th };

/** What the LINE chat will read, before staff share a page. Nothing shows without a chat. */
export function GroupPreview({ ticketId, pageId, name, pictures, onPictures }: {
  ticketId: Id<"tickets">; pageId: Id<"ticketPages">; name: string;
  pictures: boolean; onPictures: (pictures: boolean) => void;
}) {
  const copy = useCopy(words);
  const { preview, prepare } = useGroupPreview(ticketId, pageId);
  const missing = preview?.kind === "page" && preview.thumbs.length < preview.pictures;
  const asked = useRef(false);
  // A page published before the chat read along, or taken back once, has no copies yet.
  useEffect(() => {
    if (!missing || asked.current) return;
    asked.current = true;
    void prepare({ ticketId, pageId }).catch(() => {});
  }, [missing, prepare, ticketId, pageId]);
  const waiting = preview?.kind === "page" && preview.pictures > 0 && !preview.thumbs.length;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (!preview) return null;
  return <div role="group" aria-label={copy.reads(preview.chat)} className="space-y-1.5 border-s-2 border-tone-emerald ps-2.5 text-control">
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]"><MessageCircle aria-hidden className="mt-px size-3.5 shrink-0" />{copy.reads(preview.chat)}</p>
    <p className="[overflow-wrap:anywhere]">{preview.kind === "page" ? copy.page(name) : copy[preview.kind]}</p>
    {preview.kind === "page" && preview.pictures > 0 && <>
      {preview.thumbs.length > 0
        ? <div className={pictures ? "flex gap-1.5" : "flex gap-1.5 opacity-30"}>
          {preview.thumbs.map((thumb, index) => <img key={index} src={thumb} alt="" className="size-16 rounded-md object-cover object-top" />)}
        </div>
        : <p role="status" className="text-xs text-muted-foreground">{slow ? copy.slow : copy.making}</p>}
      <Choice checked={pictures} onChange={event => onPictures(event.target.checked)}>{copy.withPictures}</Choice>
    </>}
  </div>;
}
