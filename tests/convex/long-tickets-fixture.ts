/** Many Tickets with long Thai text, written as rows, for what one transaction may read. */
import type { Id } from "../../convex/_generated/dataModel";
import { ticketSearchFields } from "../../shared/search-pieces";
import { queueKey, todayKeys } from "../../shared/ticket-queue";
import { fixtures, identityTest } from "./identity-harness";
import { modules } from "./modules";

/** An Owner, a colleague and a Project, where a call that reads too much fails as on a real backend. */
export async function limitedFixture() {
  const t = identityTest(modules, { limits: true });
  const fah = await t.mutation(fixtures.staff, { email: "fah@fixture.test", name: "Fah", role: "owner" });
  const boy = await t.mutation(fixtures.staff, { email: "boy@fixture.test", name: "Boy", role: "staff" });
  const now = Date.now();
  const projectId = await t.run(({ db }) => db.insert("projects", { key: "POS", name: "Point of Sale", createdAt: now, updatedAt: now }));
  return { t, fah, boy, projectId };
}

const WORDS = "เครื่อง พิมพ์ ใบเสร็จ ไม่ ออก กระดาษ เปล่า ลูกค้า ร้าน หน้าจอ ค้าง ระบบ บันทึก ข้อมูล ยอดขาย รายงาน เชื่อมต่อ สัญญาณ บัตร ชำระเงิน อัปเดต โปรแกรม พนักงาน ข้อความ สาขา คลินิก คลังสินค้า ส่วนลด สมาชิก แจ้งเตือน".split(" ");
function thai(chars: number, seed: number) {
  let state = seed, text = "";
  while (text.length < chars) {
    state = (state * 1664525 + 1013904223) % 4294967296;
    text += WORDS[Math.floor(state / 4294967296 * WORDS.length)] + (state % 5 === 0 ? " " : "");
  }
  return text.slice(0, chars);
}

type Fixture = Awaited<ReturnType<typeof limitedFixture>>;
type Extra = {
  status?: "new" | "in_progress" | "done"; assigneeStaffId?: string; plannedFor?: number; updatedAt?: number; okWaits?: number; doneAt?: number;
  customerCheck?: "asked"; latestReply?: { role: "customer"; at: number; excerpt: string; awaitingCustomer: boolean };
};
let number = 0;
export async function longTickets({ t, projectId }: Fixture, count: number, chars: number, extra: (index: number) => Extra = () => ({})) {
  const ids: Id<"tickets">[] = [];
  for (let done = 0; done < count; done += 20) {
    ids.push(...await t.run(async ({ db }) => {
      const made: Id<"tickets">[] = [];
      for (let index = done; index < Math.min(count, done + 20); index++) {
        const now = Date.now() - index * 1000, title = `ใบเสร็จไม่ออก ${index}`, description = thai(chars, index + 1);
        const row = {
          projectId, projectKey: "POS", ticketNumber: ++number, version: 0, title, description, ...ticketSearchFields({ title, description }),
          lifecycle: "active" as const, status: "new" as const, customerQueueGroup: "active" as const, origin: "staff" as const,
          media: [], annotations: [], createdAt: now, updatedAt: now, ...extra(index),
        };
        made.push(await db.insert("tickets", { ...row, queueKey: queueKey(row), ...todayKeys(row) }));
      }
      return made;
    }));
  }
  return ids;
}
