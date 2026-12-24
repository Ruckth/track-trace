// Ticket components for the gallery, with fixed sample data and no backend.
import { useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { MediaUploadField } from "../../src/components/media-upload";
import { StaffTicketRow } from "../../src/components/staff-ticket-row";
import { TicketCard } from "../../src/components/ticket-card";
import { TicketList } from "../../src/components/ticket-row";
import { statuses } from "../../src/components/ticket-status";
import { TicketStatusMark } from "../../src/components/ticket-status-mark";
import { TicketTagList } from "../../src/components/ticket-tags";
import { TicketUrgency } from "../../src/components/ticket-urgency";
import { CustomerTicketRow } from "../../src/features/tickets/customer-ticket-row";
import { useI18n } from "../../src/lib/i18n";
import type { PendingMedia, TicketStatus } from "../../src/lib/types";

const tags = (["slate", "blue", "green", "orange", "red", "violet"] as const)
  .map((color, index) => ({ _id: `tag-${color}` as Id<"ticketTags">, name: ["Printer", "Checkout", "Stock", "Receipt", "Urgent repair", "Branch 12"][index], color }));
const titles = [
  "Receipt printer stops after the second copy and the drawer stays locked during the evening close",
  "Barcode scanner reads twice", "Discount line appears twice on the receipt", "ใบเสร็จว่างหลังปิดรอบและลิ้นชักเก็บเงินไม่เปิด", "Sales report shows yesterday",
];
const tickets = statuses.map(({ value }, index) => ({
  _id: `gallery-${value}` as Id<"tickets">, _creationTime: index, projectId: "project-POS" as Id<"projects">, projectKey: "POS",
  ticketNumber: 140 + index, title: titles[index], excerpt: index === 1 ? undefined : "It happens on both tills since the last update and restarting does not help.",
  status: value, createdAt: Date.UTC(2026, 9, 1 + index), updatedAt: Date.now() - index * 5_400_000, urgencyScore: [92, 64, undefined, 41, 12][index],
  mediaCount: [3, 0, 1, 2, 0][index], annotationCount: [2, 0, 0, 1, 0][index], version: 0, lifecycle: "active", origin: "customer",
  tags: index === 0 ? tags.slice(0, 2) : index === 3 ? tags.slice(4) : [], tagIds: [],
  ...value === "waiting" ? { latestReply: { role: "staff", at: Date.now(), excerpt: "Which printer model is it?", awaitingCustomer: true } } : {},
}) as unknown as TicketSummary);

export function TicketsExample() {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string>(tickets[1]._id);
  const [log, setLog] = useState("");
  const move = (id: Id<"tickets">, status: TicketStatus) => setLog(current => `${current}${id}:${status} `);
  return <>
    <div className="flex flex-wrap items-center gap-2">
      {statuses.map(status => <TicketStatusMark key={status.value} status={status.value} label={t(status.labelKey)} />)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <TicketTagList tags={tags} />
      {[92, 64, 41, 12, undefined].map((score, index) => <TicketUrgency key={index} score={score} />)}
    </div>
    <TicketList>{tickets.map(item => <li key={item._id} data-example="staff-row">
      <StaffTicketRow item={item} showUnscored selected={item._id === selected} onSelect={setSelected} onMove={move} onRestore={() => undefined} />
    </li>)}</TicketList>
    <TicketList>{tickets.map(item => <li key={item._id} data-example="customer-row">
      <CustomerTicketRow item={item} selected={false} onSelect={setSelected} />
    </li>)}</TicketList>
    <div className="grid gap-2" style={{ maxWidth: 280 }}>
      {tickets.slice(0, 2).map(item => <TicketCard key={item._id} item={item} onSelect={setSelected} onMove={move} />)}
      <TicketCard item={tickets[3]} onSelect={setSelected} onMove={move} directMoves />
    </div>
    <output data-testid="ticket-log" className="block text-sm">{log.trim()}</output>
  </>;
}

const pixel = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#94a3b8"/><path d="M0 34l14-12 10 8 12-14 12 12v20H0z" fill="#475569"/></svg>');
const files = ["counter.png", "receipt-printer-front-panel-during-evening-close-2026-11-14.png", "till.jpg"].map((name, index) => ({
  id: `file-${index}`, file: new File(["x"], name, { type: name.endsWith("png") ? "image/png" : "image/jpeg" }), previewUrl: pixel, isVideo: false,
}) as PendingMedia);

export function AttachmentsExample() {
  const [items, setItems] = useState(files);
  return <div style={{ maxWidth: 560 }}>
    <MediaUploadField items={items} ticketTitle="Receipt printer" annotationCounts={{ "file-1": 2 }} onItemsChange={setItems} onFilesAdded={added => setItems(current => [...current, ...added.map(file => ({ id: `file-${file.name}`, file, previewUrl: URL.createObjectURL(file), isVideo: false }) as PendingMedia)])}
      onRenameAttachment={() => undefined} onPreviewItem={() => undefined} onEditImage={() => undefined}
      onRequestRemove={item => setItems(current => current.filter(file => file.id !== item.id))} />
  </div>;
}
