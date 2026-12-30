import type { Language } from "./language";
import type { TranslationKey } from "./shared-copy";

/**
 * What customers read instead of the shared string: an "issue" (เรื่อง), never a
 * "Ticket". `t` uses these under the customer audience and falls back to the
 * shared string for every other key. Both languages override the same keys.
 * Keep them short: customers read them on a phone, between other work.
 */
const en = {
  ticket: "Issue",
  yourTickets: "Your issues",
  customerPortalSubtitle: "Your issues",
  newTicket: "New issue",
  resumeTicket: "Continue issue",
  submitTicket: "Send",
  dropIntoTicket: "Drop to add to this issue",
  dropIntoNewTicket: "Drop to add to the new issue",
  ticketSubmitted: "Sent. We'll reply in this issue.",
  savingTicket: "Saving…",
  submitFailed: "Couldn't send.",
  reviewTicket: "Review",
  composerUntitled: "No topic yet",
  retryFrozenTicket: "We're not sure it was sent. Tap Send again; it won't be sent twice.",
  startTicketInProject: "Start in this Project",
  customerQueueDraftProject: "Draft kept in {{project}}. Finish or discard it first.",
  submissionUnknown: "We're not sure it was sent. Tap Send again; it won't be sent twice.",
  threadRetry: "We're not sure it was sent. Tap Send again; it won't be sent twice.",

  skipToTickets: "Skip to issues",
  filterTickets: "Filter issues",
  customerQueueSearch: "Search issues",
  feedLatestReply: "{{name}}: {{reply}}",
  customerQueueSearchEmpty: "No matching issues.",
  loadOlder: "Older issues",
  syncingTickets: "Loading your issues…",
  myTicketsEmpty: "No issues yet.",
  myTicketsEmptyHint: "Tell us what's wrong. Photos help.",

  viewTicket: "Open issue {{ticket}}",
  detailBack: "Back",
  editTicket: "Edit issue",
  versionConflict: "This issue changed. Check it and try again.",
  operationUnknown: "Not confirmed. Check the issue first.",
  ticketMissing: "This issue is no longer available.",
  draftLocked: "Sending. Add notes after.",
  readOnlyNoteDraft: "Read-only now. Copy your note before closing.",
  annotationLimitExceeded: "This issue has too many notes.",
  pilotMediaDisabled: "Text only for now.",

  ticketNumber: "Issue number",
  ticketReference: "Issue number",
  ticketCopied: "Number copied",
  olderTicketEvents: "Show older activity",

  ticketDeleted: "Issue deleted",
  archiveTicketAction: "Archive issue",
  archiveTicketDescription: "It leaves your list. You can bring it back for 30 days.",
  archivedFromList: "{{ticket}} archived",
  archivedTicketNotice: "Already archived.",
  archiveRetryTicket: "Still open. Confirm to archive again.",
  archiveReviewTicket: "This changed. Check before confirming.",
  archiveUnknownTicket: "Not confirmed. Check again first.",
  archiveChangedTicket: "This changed. Check again.",

  ticketInbox: "Updates",
  inboxUpdates: "Issue updates",
  emptyInbox: "No updates yet.",

  serviceUnavailable: "Not available right now",
  customerSignInDescription: "See your issues or add one.",
  openWorkspace: "Open my issues",
  recoverLostBoth: "Lost password and recovery code? Ask for a new invitation. It makes a new account; old issues stay on the old one.",
  recoveryEnrollmentDescription: "Save a recovery code to see your issues.",

  // A status is shown as what it means for the customer.
  new: "Sent",
  acknowledged: "We're on it",
  inProgress: "We're on it",
  waiting: "Your turn",
  done: "Fixed",
} satisfies Partial<Record<TranslationKey, string>>;

const th: Record<keyof typeof en, string> = {
  ticket: "เรื่อง",
  yourTickets: "เรื่องที่แจ้ง",
  customerPortalSubtitle: "เรื่องที่แจ้ง",
  newTicket: "แจ้งปัญหา",
  resumeTicket: "ทำต่อ",
  submitTicket: "ส่งเรื่อง",
  dropIntoTicket: "วางเพื่อเพิ่มในเรื่องนี้",
  dropIntoNewTicket: "วางเพื่อเพิ่มในเรื่องใหม่",
  ticketSubmitted: "ส่งเรื่องแล้ว ทีมจะตอบในเรื่องนี้",
  savingTicket: "กำลังบันทึก…",
  submitFailed: "ส่งไม่สำเร็จ",
  reviewTicket: "ตรวจสอบ",
  composerUntitled: "ยังไม่มีหัวข้อ",
  retryFrozenTicket: "ไม่แน่ใจว่าส่งสำเร็จไหม กดส่งอีกครั้งได้เลย จะไม่ส่งซ้ำ",
  startTicketInProject: "เริ่มในโปรเจกต์นี้",
  customerQueueDraftProject: "ฉบับร่างอยู่ใน {{project}} ทำต่อหรือทิ้งก่อน",
  submissionUnknown: "ไม่แน่ใจว่าส่งสำเร็จไหม กดส่งอีกครั้งได้เลย จะไม่ส่งซ้ำ",
  threadRetry: "ไม่แน่ใจว่าส่งสำเร็จไหม กดส่งอีกครั้งได้เลย จะไม่ส่งซ้ำ",

  skipToTickets: "ข้ามไปที่เรื่อง",
  filterTickets: "กรองเรื่อง",
  customerQueueSearch: "ค้นหาเรื่อง",
  feedLatestReply: "{{name}}: {{reply}}",
  customerQueueSearchEmpty: "ไม่พบเรื่องที่ค้นหา",
  loadOlder: "เรื่องก่อนหน้านี้",
  syncingTickets: "กำลังโหลดเรื่อง…",
  myTicketsEmpty: "ยังไม่มีเรื่องที่แจ้ง",
  myTicketsEmptyHint: "บอกเราว่าติดอะไร แนบรูปได้ยิ่งดี",

  viewTicket: "เปิดเรื่อง {{ticket}}",
  detailBack: "กลับ",
  editTicket: "แก้ไขเรื่อง",
  versionConflict: "เรื่องนี้มีการเปลี่ยนแปลง ตรวจสอบแล้วลองอีกครั้ง",
  operationUnknown: "ยังไม่ยืนยันผล ตรวจสอบเรื่องก่อน",
  ticketMissing: "ไม่พบเรื่องนี้แล้ว",
  draftLocked: "กำลังส่ง เพิ่มหมายเหตุได้ภายหลัง",
  readOnlyNoteDraft: "แก้ไม่ได้แล้ว คัดลอกหมายเหตุไว้ก่อนปิด",
  annotationLimitExceeded: "เรื่องนี้มีหมายเหตุเต็มแล้ว",
  pilotMediaDisabled: "ตอนนี้ส่งได้เฉพาะข้อความ",

  ticketNumber: "เลขที่แจ้ง",
  ticketReference: "เลขที่แจ้ง",
  ticketCopied: "คัดลอกเลขแล้ว",
  olderTicketEvents: "ดูประวัติก่อนหน้า",

  ticketDeleted: "ลบเรื่องแล้ว",
  archiveTicketAction: "เก็บเข้าคลัง",
  archiveTicketDescription: "เรื่องจะออกจากรายการ นำกลับได้ภายใน 30 วัน",
  archivedFromList: "เก็บ {{ticket}} เข้าคลังแล้ว",
  archivedTicketNotice: "เก็บเข้าคลังไปแล้ว",
  archiveRetryTicket: "เรื่องยังอยู่ กดยืนยันเพื่อเก็บอีกครั้ง",
  archiveReviewTicket: "เรื่องมีการเปลี่ยนแปลง ตรวจสอบก่อนยืนยัน",
  archiveUnknownTicket: "ยังไม่ยืนยันผล กดตรวจสอบอีกครั้งก่อน",
  archiveChangedTicket: "เรื่องมีการเปลี่ยนแปลง กดตรวจสอบอีกครั้ง",

  ticketInbox: "การแจ้งเตือน",
  inboxUpdates: "อัปเดตเรื่อง",
  emptyInbox: "ยังไม่มีอัปเดต",

  serviceUnavailable: "ระบบยังใช้ไม่ได้ตอนนี้",
  customerSignInDescription: "ดูเรื่องที่แจ้ง หรือแจ้งปัญหาใหม่",
  openWorkspace: "เปิดเรื่องที่แจ้ง",
  recoverLostBoth: "ลืมทั้งรหัสผ่านและรหัสกู้คืน? ขอคำเชิญใหม่ จะได้บัญชีใหม่ เรื่องเก่าอยู่ในบัญชีเดิม",
  recoveryEnrollmentDescription: "บันทึกรหัสกู้คืนก่อนดูเรื่องของคุณ",

  new: "ส่งแล้ว",
  acknowledged: "ทีมกำลังดูแล",
  inProgress: "ทีมกำลังดูแล",
  waiting: "รอคุณตอบ",
  done: "แก้ไขแล้ว",
};

export const customerCopy: Record<Language, Partial<Record<TranslationKey, string>>> = { en, th };
