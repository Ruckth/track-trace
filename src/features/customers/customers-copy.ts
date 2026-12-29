import { useCopy } from "@/lib/i18n";
import type { Doc } from "@convex/_generated/dataModel";

type Told = NonNullable<Doc<"tickets">["toldVia"]>;
type Contact = "app" | "line" | Told;

const en = {
  customer: "Customer", noCustomer: "No customer", everyCustomer: "All customers", changeCustomer: "Change the customer",
  // Choosing one
  search: "Name of a customer or person", noMatch: "No customer has this name.", elsewhere: "In another Project", clear: "Clear the customer",
  chooseOrClear: "Choose from the list or clear the field.", chosenNow: (name: string) => `“${name}” is chosen. Check it, then press again.`,
  add: (name: string) => `Add “${name}”`, open: "Show customers",
  person: "Person", everyone: "Everyone there",
  allRead: (name: string) => `Everyone from ${name} in this Project can read it.`,
  onlyReads: (person: string) => `Only ${person} can read it.`,
  oneReads: (person: string) => `It is Restricted: only ${person} can read it.`,
  noneRead: "It is Restricted: only the team can read it until you choose a person.", teamReads: "Only the team can read it.",
  giveTitle: (ticket: string, name: string) => `Give ${ticket} to ${name}?`,
  takeTitle: (ticket: string) => `${ticket} without a customer?`,
  takeBody: (from: string) => `${from} can no longer read it.`,
  save: "Save", showCustomer: "Open the customer",
  undoSaid: (from: string) => `Not undone. Something was written or changed since${from ? `, and ${from} would read it` : ""}.`,
  priceAgain: "The price has to be asked again.",
  // A new Ticket
  forWhom: "For", told: "How they told us",
  via: { phone: "Phone", visit: "Visit", chat: "Chat" } satisfies Record<Told, string>,
  // The list and one customer
  addCustomer: "Add a customer", name: "Name", rename: "Change the name", nameHint: "Its people see this name on the monthly report.",
  find: "Search customers", moreCustomers: "Only the first 500 are here.",
  openTickets: (count: number): string => count ? `${count} open` : "Nothing open",
  fixed: (count: number, more: boolean) => `${count}${more ? "+" : ""} fixed this month`,
  contact: (when: string, how: string) => `Last heard ${when}, ${how}`,
  how: { app: "in the app", line: "on LINE", phone: "by phone", visit: "in person", chat: "by chat" } satisfies Record<Contact, string>,
  tickets: "Tickets", allTickets: "All its Tickets", noTickets: "No Tickets yet.",
  people: "People", noPeople: "Nobody can sign in for them yet.", notHere: (project: string) => `Not in ${project}`,
  groups: "LINE", unnamedGroup: "Group without a name", unnamedChat: "Chat without a name",
  forPerson: (name: string) => `More for ${name}`,
  invite: "Invite somebody", inviteTo: (name: string) => `The link adds one person to ${name}.`, inviteNew: "The link makes a new customer with the person’s name.",
  gone: "This customer is not in the Project any more.",
  // Moving a person
  move: "Move to another customer", moveTitle: (name: string) => `Move ${name}`, moveTo: "To",
  bring: "Take along what they sent and their LINE chats",
  movedReads: (name: string, to: string) => `${name} reads what ${to} has, at once.`,
  bringYes: (to: string) => `Everyone from ${to} can read what goes along.`,
  bringNo: (from: string) => `What they sent stays with ${from}. They can no longer read it.`,
  bringStays: (count: number, more: boolean, from: string) => count === 0 ? `A Ticket on which somebody else from ${from} wrote or answered stays there.`
    : count === 1 && !more ? `1 Ticket stays with ${from}, because somebody else there wrote or answered on it.`
    : `${count}${more ? "+" : ""} Tickets stay with ${from}, because somebody else there wrote or answered on them.`,
  chatStays: (from: string) => `Their LINE chat stays with ${from} too. Choose another person for it in the LINE settings, or the bot opens no Tickets there.`,
  reportsStay: (from: string) => `Monthly reports that were sent stay with ${from}.`,
  moveNow: "Move", moved: (name: string, to: string) => `${name} is with ${to} now.`,
  errors: {
    CUSTOMER_NAME_TAKEN: "There is a customer with this name already. Choose it from the list.",
    INVALID_CUSTOMER_NAME: "Write a name of up to 80 letters.",
    CUSTOMER_NOT_FOUND: "This customer is not there any more.",
    PERSON_OF_ANOTHER_CUSTOMER: "This person is with another customer now. Choose again.",
    TICKET_NEEDS_CUSTOMER: "Something was already said between the team and a customer here, so this Ticket keeps one.",
    CUSTOMER_NOT_READY: "This person can’t be moved yet. Try again later.",
    CUSTOMER_MOVE_RUNNING: "This person is still being moved. Try again in a minute.",
  } as Record<string, string>,
};

const th: typeof en = {
  customer: "ลูกค้า", noCustomer: "ไม่มีลูกค้า", everyCustomer: "ลูกค้าทั้งหมด", changeCustomer: "เปลี่ยนลูกค้า",
  search: "ชื่อลูกค้าหรือชื่อคน", noMatch: "ไม่มีลูกค้าชื่อนี้", elsewhere: "อยู่ในโปรเจกต์อื่น", clear: "ล้างลูกค้าที่เลือก",
  chooseOrClear: "เลือกจากรายการหรือล้างช่องนี้", chosenNow: name => `เลือก “${name}” แล้ว ตรวจดูก่อนกดอีกครั้ง`,
  add: name => `เพิ่ม “${name}”`, open: "แสดงรายชื่อลูกค้า",
  person: "คน", everyone: "ทุกคนของลูกค้า",
  allRead: name => `ทุกคนของ ${name} ในโปรเจกต์นี้อ่านได้`,
  onlyReads: person => `อ่านได้เฉพาะ ${person}`,
  oneReads: person => `จำกัดการเข้าถึง: อ่านได้เฉพาะ ${person}`,
  noneRead: "จำกัดการเข้าถึง: อ่านได้เฉพาะทีมงาน จนกว่าจะเลือกคน", teamReads: "อ่านได้เฉพาะทีมงาน",
  giveTitle: (ticket, name) => `ให้ ${ticket} เป็นของ ${name} ไหม`,
  takeTitle: ticket => `ให้ ${ticket} ไม่มีลูกค้าไหม`,
  takeBody: from => `${from} จะอ่านไม่ได้แล้ว`,
  save: "บันทึก", showCustomer: "เปิดหน้าลูกค้า",
  undoSaid: from => `ไม่ได้เลิกทำ เพราะมีการเขียนหรือแก้ไขหลังจากนั้น${from ? ` และ ${from} จะอ่านได้` : ""}`,
  priceAgain: "ต้องถามเรื่องราคาอีกครั้ง",
  forWhom: "ให้ลูกค้า", told: "ลูกค้าแจ้งทาง",
  via: { phone: "โทรศัพท์", visit: "พบกัน", chat: "แชต" },
  addCustomer: "เพิ่มลูกค้า", name: "ชื่อ", rename: "เปลี่ยนชื่อ", nameHint: "คนของลูกค้าเห็นชื่อนี้ในรายงานประจำเดือน",
  find: "ค้นหาลูกค้า", moreCustomers: "แสดงเฉพาะ 500 รายแรก",
  openTickets: count => count ? `ค้างอยู่ ${count}` : "ไม่มีงานค้าง",
  fixed: (count, more) => `แก้แล้วเดือนนี้ ${count}${more ? "+" : ""}`,
  contact: (when, how) => `ติดต่อล่าสุด ${when} ${how}`,
  how: { app: "ในแอป", line: "ทาง LINE", phone: "ทางโทรศัพท์", visit: "พบกัน", chat: "ทางแชต" },
  tickets: "Ticket", allTickets: "Ticket ทั้งหมด", noTickets: "ยังไม่มี Ticket",
  people: "คนของลูกค้า", noPeople: "ยังไม่มีใครเข้าสู่ระบบแทนลูกค้ารายนี้ได้", notHere: project => `ไม่อยู่ใน ${project}`,
  groups: "LINE", unnamedGroup: "กลุ่มที่ไม่มีชื่อ", unnamedChat: "แชตที่ไม่มีชื่อ",
  forPerson: name => `ตัวเลือกของ ${name}`,
  invite: "เชิญคนเพิ่ม", inviteTo: name => `ลิงก์นี้เพิ่มหนึ่งคนให้ ${name}`, inviteNew: "ลิงก์นี้สร้างลูกค้าใหม่ตามชื่อของคนที่เข้าร่วม",
  gone: "ลูกค้ารายนี้ไม่อยู่ในโปรเจกต์แล้ว",
  move: "ย้ายไปลูกค้ารายอื่น", moveTitle: name => `ย้าย ${name}`, moveTo: "ไปที่",
  bring: "นำเรื่องที่เคยส่งและแชต LINE ไปด้วย",
  movedReads: (name, to) => `${name} จะอ่านงานของ ${to} ได้ทันที`,
  bringYes: to => `ทุกคนของ ${to} จะอ่านสิ่งที่นำไปด้วยได้`,
  bringNo: from => `เรื่องที่เคยส่งจะอยู่กับ ${from} ต่อ และคนนี้จะอ่านไม่ได้แล้ว`,
  bringStays: (count, more, from) => count === 0 ? `Ticket ที่คนอื่นของ ${from} เขียนหรือตอบไว้จะอยู่ที่เดิม`
    : `Ticket ${count}${more ? "+" : ""} รายการจะอยู่กับ ${from} ต่อ เพราะมีคนอื่นของที่นั่นเขียนหรือตอบไว้`,
  chatStays: from => `แชต LINE ก็จะอยู่กับ ${from} ต่อ ต้องเลือกคนใหม่ให้แชตในการตั้งค่า LINE ไม่อย่างนั้นบอตจะไม่เปิด Ticket จากแชตนั้น`,
  reportsStay: from => `รายงานประจำเดือนที่ส่งแล้วจะอยู่กับ ${from} ต่อ`,
  moveNow: "ย้าย", moved: (name, to) => `${name} อยู่กับ ${to} แล้ว`,
  errors: {
    CUSTOMER_NAME_TAKEN: "มีลูกค้าชื่อนี้อยู่แล้ว เลือกจากรายการได้เลย",
    INVALID_CUSTOMER_NAME: "เขียนชื่อไม่เกิน 80 ตัวอักษร",
    CUSTOMER_NOT_FOUND: "ไม่มีลูกค้ารายนี้แล้ว",
    PERSON_OF_ANOTHER_CUSTOMER: "คนนี้อยู่กับลูกค้ารายอื่นแล้ว โปรดเลือกใหม่",
    TICKET_NEEDS_CUSTOMER: "ทีมงานกับลูกค้าเคยคุยกันใน Ticket นี้แล้ว จึงต้องมีลูกค้าเสมอ",
    CUSTOMER_NOT_READY: "ยังย้ายคนนี้ไม่ได้ โปรดลองอีกครั้งภายหลัง",
    CUSTOMER_MOVE_RUNNING: "กำลังย้ายคนนี้อยู่ โปรดลองอีกครั้งในอีกสักครู่",
  },
};

export const customersCopy = { en, th };
export const useCustomersCopy = () => useCopy(customersCopy);
