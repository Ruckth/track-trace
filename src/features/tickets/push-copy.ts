import { useCopy } from "@/lib/i18n";

/** Notifications on a staff phone, in the Ticket inbox settings. */
const en = {
  title: "Notifications on this device",
  on: "On. What is new here reaches this device, from 8:00 to 21:00.",
  off: "Off on this device.",
  blocked: "Your browser has blocked notifications. Allow them for this site in the browser or phone settings, then come back.",
  homeScreen: "On an iPhone, first tap Share, then “Add to Home Screen”. Open the app from there and turn this on.",
  unsupported: "This browser cannot show notifications.",
  failed: "Notifications could not be turned on. Try again.",
  devices: "Your devices",
  thisDevice: "this device",
  signedOut: "signed out there",
  remove: "Remove",
  removeName: (name: string) => `Remove ${name}`,
};

const th: typeof en = {
  title: "การแจ้งเตือนบนอุปกรณ์นี้",
  on: "เปิดอยู่ เรื่องใหม่ในกล่องนี้จะเตือนที่อุปกรณ์นี้ ตั้งแต่ 8:00 ถึง 21:00 น.",
  off: "ปิดอยู่บนอุปกรณ์นี้",
  blocked: "เบราว์เซอร์บล็อกการแจ้งเตือนไว้ อนุญาตให้เว็บนี้ในการตั้งค่าของเบราว์เซอร์หรือโทรศัพท์ แล้วกลับมาใหม่",
  homeScreen: "บน iPhone ให้แตะปุ่มแชร์ แล้วแตะ “เพิ่มไปยังหน้าจอโฮม” ก่อน จากนั้นเปิดแอปจากหน้าจอโฮมแล้วเปิดการแจ้งเตือน",
  unsupported: "เบราว์เซอร์นี้แสดงการแจ้งเตือนไม่ได้",
  failed: "เปิดการแจ้งเตือนไม่สำเร็จ ลองอีกครั้ง",
  devices: "อุปกรณ์ของคุณ",
  thisDevice: "อุปกรณ์นี้",
  signedOut: "ออกจากระบบที่อุปกรณ์นั้นแล้ว",
  remove: "ลบ",
  removeName: name => `ลบ ${name}`,
};

export const pushCopy = { en, th };
export const usePushCopy = () => useCopy(pushCopy);
