import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { useCopy } from "@/lib/i18n";
import { smallPictureUrl } from "@/lib/small-picture";
import { cn } from "@/lib/utils";
import { CHAT_PICTURES } from "../../../shared/chat-picture";
import { useAddChatPhoto, useChatPhotos } from "./adapters/line";
import { chatCopy } from "./chat-copy";

const en = { photos: "Photos for the chat", failed: "A photo could not be added. The message goes without it.", photo: (name: string) => `Send ${name}` };
const th: typeof en = { photos: "รูปที่จะส่งในแชต", failed: "เพิ่มรูปไม่สำเร็จ ข้อความจะส่งโดยไม่มีรูปนั้น", photo: name => `ส่ง ${name}` };
const words = { en, th };

/** The Ticket's own photos, small, to tick. A tick makes the chat's copy at once, so sending waits for nothing. */
export function ClosePhotos({ ticketId, picked, onPick }: { ticketId: Id<"tickets">; picked: string[]; onPick: (picked: string[]) => void }) {
  const copy = useCopy(words);
  const photos = useChatPhotos(ticketId);
  const add = useAddChatPhoto();
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const sent = useRef(new Set<string>());
  useEffect(() => {
    // Also the ticks of a sheet opened again: their copies may be gone.
    for (const { key, url } of photos ?? []) {
      if (!picked.includes(key) || sent.current.has(key)) continue;
      sent.current.add(key);
      const missed = () => { sent.current.delete(key); setFailed(before => new Set(before).add(key)); };
      void chatCopy(url).then(bytes => add({ ticketId, mediaKey: key, bytes })).then(stored => { if (!stored) missed(); }, missed);
    }
  }, [photos, picked, add, ticketId]);
  if (!photos?.length) return null;
  const full = picked.length >= CHAT_PICTURES;
  function toggle(key: string, on: boolean) {
    setFailed(before => { const next = new Set(before); next.delete(key); return next; });
    onPick(on ? [...picked, key] : picked.filter(item => item !== key));
  }
  return <fieldset className="min-w-0 space-y-1">
    <legend className="text-xs font-medium">{copy.photos} <span className="font-normal tabular-nums text-muted-foreground">{picked.length}/{CHAT_PICTURES}</span></legend>
    <div className="flex flex-wrap gap-1.5">
      {photos.map(({ key, name, url }) => {
        const on = picked.includes(key);
        return <label key={key} className={cn("relative size-14 overflow-hidden rounded-md border has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
          on && "border-primary ring-2 ring-primary", !on && full ? "cursor-not-allowed opacity-40" : "cursor-pointer")}>
          <input type="checkbox" className="sr-only" aria-label={copy.photo(name)} checked={on} disabled={!on && full} onChange={event => toggle(key, event.target.checked)} />
          <img src={smallPictureUrl(url)} alt="" className="size-full object-cover" />
          {on && <Check aria-hidden className="absolute end-0.5 top-0.5 size-4 rounded-full bg-primary p-0.5 text-primary-foreground" />}
        </label>;
      })}
    </div>
    {picked.some(key => failed.has(key)) && <p role="alert" className="text-xs text-destructive">{copy.failed}</p>}
  </fieldset>;
}
