// Every state of the chat, with fixed messages and no backend: as a customer reads it, and as the team does.
import { useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { ChatList } from "../../src/features/tickets/chat/chat-list";
import { chatDays, type Entry } from "../../src/features/tickets/chat/items";
import { MessageText } from "../../src/features/tickets/chat/message-text";
import { progressLines, type ProgressChange } from "../../src/features/tickets/chat/progress";
import type { TicketMessage } from "../../src/features/tickets/adapters/conversation";
import { AudienceProvider } from "../../src/lib/i18n";
import { clearPicture } from "./clear-picture";

const picture = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#c9b38a"/><rect x="180" y="150" width="280" height="190" rx="16" fill="#3f4a56"/><rect x="230" y="90" width="180" height="90" fill="#f7f5ef"/></svg>');
const noon = new Date().setHours(12, 0, 0, 0), minute = 60_000, day = 86_400_000;
const messageId = (name: string) => `chat-${name}` as Id<"ticketMessages">;
const file = (name: string, type = "image/png") => ({ key: name, name, type, size: 1, url: type.startsWith("video/") ? "" : name === "two.png" ? clearPicture : picture });

function said(role: "customer" | "staff", at: number, name: string, message: Partial<TicketMessage>): Entry {
  const id = messageId(name);
  return { id, role, at, message: { _id: id, _creationTime: at, role, body: "", media: [], ...message } as TicketMessage };
}
const long = Array.from({ length: 30 }, (_, index) => `${index + 1}. Open the cover, clean the sensor and close it again.`).join("\n");
const thai = "ใบเสร็จว่างหลังปิดรอบและลิ้นชักเก็บเงินไม่เปิด ลองปิดเครื่องแล้วเปิดใหม่ก็ยังเหมือนเดิม ".repeat(14);

const entries: Entry[] = [
  { id: "opening", role: "customer", at: noon - 3 * day },
  said("staff", noon - 3 * day + 10 * minute, "hello", { body: "Thanks, we are looking at it now." }),
  said("staff", noon - 3 * day + 12 * minute, "photo-please", { body: "Can you send a photo of the front of the printer?" }),
  said("customer", noon - 3 * day + 30 * minute, "photo", { body: "Here it is. The red light blinks twice.", media: [file("front-of-the-printer-at-the-second-counter-2026-11-14.png")] as TicketMessage["media"] }),
  said("customer", noon - 3 * day + 31 * minute, "photos", { media: [file("one.png"), file("two.png"), file("clip.mp4", "video/mp4")] as TicketMessage["media"] }),
  said("staff", noon - day, "guide", {
    body: "That is the paper sensor. Follow https://support.example.com/printers/tm-t88/how-to-clean-the-paper-sensor?lang=en, then print again.",
    inReplyTo: messageId("photo"), quote: { id: messageId("photo"), role: "customer", body: "Here it is. The red light blinks twice.", hasMedia: true } as TicketMessage["quote"],
  }),
  said("staff", noon - day + minute, "link", { body: "", link: { kind: "external", url: "https://support.example.com/printers" } as TicketMessage["link"] }),
  said("customer", noon - day + 60 * minute, "long", { body: long }),
  said("customer", noon - day + 61 * minute, "thai", { body: thai }),
  said("staff", noon - 30 * minute, "ask", { body: "Which printers stop?", ask: { id: "ask", kind: "questions", state: "open", title: "Which printers stop?", questionCount: 3 } as TicketMessage["ask"] }),
  said("staff", noon - 29 * minute, "note", { body: "Is it this cable?", evidence: { kind: "annotation", available: true, annotationId: "a", annotationKind: "point", label: 1, mediaKey: "one.png", mediaName: "one.png", mediaType: "image/png", text: "The cable at the back" } }),
  said("staff", noon - 28 * minute, "gone", { body: "And this one?", evidence: { kind: "media", available: false } as TicketMessage["evidence"] }),
  said("customer", noon - 10 * minute, "short", { body: "ok" }),
];
const changes = [
  { id: "4", at: noon - 11 * minute, status: "new", by: "customer" },
  { id: "3", at: noon - 20 * minute, status: "done", by: "team" },
  { id: "1", at: noon - 3 * day + 9 * minute, status: "acknowledged", by: "team" },
] as unknown as ProgressChange[];

export function ChatExample() {
  const [log, setLog] = useState("");
  const add = (text: string) => setLog(current => `${current}${text} `);
  const lines = progressLines(changes, { confirmed: true });
  const actions = {
    onReply: (message: TicketMessage) => add(`reply:${message._id}`), onJump: (id: Id<"ticketMessages">) => add(`jump:${id}`),
    onOpenAsk: (id: string) => add(`ask:${id}`), onOpenMedia: (key: string) => add(`open:${key}`), onOpenEvidence: () => add("evidence"), urlOf: () => undefined,
  };
  return <>
    {(["customer", "staff"] as const).map(mine => <AudienceProvider key={mine} audience={mine}>
      <div data-chat-side={mine} className="border-b pb-3">
        <ChatList mine={mine} justSent days={chatDays(mine === "customer" ? entries : entries.slice(1), lines, { mine, newFrom: noon - 40 * minute })}
          opening={<MessageText text="The receipt printer at counter 2 stops after the second copy, and the drawer stays locked." />} {...actions} />
      </div>
    </AudienceProvider>)}
    <output data-testid="chat-log" className="block text-sm [overflow-wrap:anywhere]">{log.trim()}</output>
  </>;
}
