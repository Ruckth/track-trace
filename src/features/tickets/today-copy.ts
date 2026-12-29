import { TODAY_GROUP_TITLES, type TodayGroupId } from "../../../shared/ticket-today";

const en = {
  whose: "Whose Tickets", mine: "Me", team: "Team", nobody: "Nobody", inactive: "no longer active",
  groups: TODAY_GROUP_TITLES as Record<TodayGroupId, string>,
  empty: "Nothing is waiting here today.",
  openCount: (count: string): string => `${count} open`,
  oldest: (days: number): string => days < 1 ? "oldest from today" : `oldest ${days} ${days === 1 ? "day" : "days"}`,
  showAll: (count: number): string => `Show all ${count}`,
  showFewer: "Show fewer", seePrice: "See the price",
  notShown: (count: string): string => `${count} more not shown`,
};

const th: typeof en = {
  whose: "Ticket ของใคร", mine: "ของฉัน", team: "ทีม", nobody: "ไม่มีคนรับ", inactive: "ไม่ได้ใช้งานแล้ว",
  groups: {
    wrote: "ลูกค้าส่งข้อความมา", due: "ถึงกำหนดวันนี้หรือเลยกำหนด", price: "ราคารอคุณตกลง", nobody: "ยังไม่มีคนรับ",
    quiet: "เงียบมา 3 วันทำการ", check: "รอลูกค้าตรวจเกิน 3 วันทำการ",
  },
  empty: "วันนี้ไม่มีอะไรรออยู่ตรงนี้",
  openCount: count => `ค้าง ${count}`,
  oldest: days => days < 1 ? "เก่าสุดเปิดวันนี้" : `เก่าสุด ${days} วัน`,
  showAll: count => `ดูทั้งหมด ${count}`,
  showFewer: "ย่อ", seePrice: "ดูราคา",
  notShown: count => `อีก ${count} ไม่ได้แสดง`,
};

export const todayCopy = { en, th };
