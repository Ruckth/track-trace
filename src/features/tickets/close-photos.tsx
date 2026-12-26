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

/** The Ticket's own photos, small, to choose. A chosen one makes the chat's copy at once, so sending waits for nothing. */
export function ClosePhotos({ ticketId, picked, onPick }: { ticketId: Id<"tickets">; picked: string[]; onPick: (picked: string[]) => void }) {
  const copy = useCopy(words);
  const photos = useChatPhotos(ticketId);
  const add = useAddChatPhoto();
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const sent = useRef(new Set<string>());
  useEffect(() => {
    // Also the choices of a sheet opened again: their copies may be gone.
    for (const { key, url } of photos ?? []) {
      if (!picked.includes(key) || sent.current.has(key)) continue;
      sent.current.add(key);
      // It stays in `sent`: only letting go of it and choosing it again tries once more.
      const missed = () => setFailed(before => new Set(before).add(key));
      void chatCopy(url).then(bytes => add({ ticketId, mediaKey: key, bytes })).then(stored => { if (!stored) missed(); }, missed);
    }
  }, [photos, picked, add, ticketId]);
  if (!photos?.length) return null;
  const full = picked.length >= CHAT_PICTURES;
  function toggle(key: string, on: boolean) {
    if (!on) sent.current.delete(key);
    setFailed(before => { const next = new Set(before); next.delete(key); return next; });
    onPick(on ? [...picked, key] : picked.filter(item => item !== key));
  }
  return <fieldset className="min-w-0 space-y-1">
    <legend className="text-xs font-medium">{copy.photos} <span className="font-normal tabular-nums text-muted-foreground">{picked.length}/{CHAT_PICTURES}</span></legend>
    <div className="flex flex-wrap gap-1.5">
      {photos.map(({ key, name, url }) => {
        const on = picked.includes(key);
        return <button key={key} type="button" aria-label={copy.photo(name)} aria-pressed={on} disabled={!on && full} onClick={() => toggle(key, !on)}
          className={cn("relative size-14 overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-40", on && "ring-2 ring-primary")}>
          <img src={smallPictureUrl(url)} alt="" className="size-full object-cover" />
          {on && <Check aria-hidden className="absolute end-0.5 top-0.5 size-4 rounded-full bg-primary p-0.5 text-primary-foreground" />}
        </button>;
      })}
    </div>
    {picked.some(key => failed.has(key)) && <p role="alert" className="text-xs text-destructive">{copy.failed}</p>}
  </fieldset>;
}
