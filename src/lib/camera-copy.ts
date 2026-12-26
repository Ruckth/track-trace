import { useCopy } from "@/lib/i18n";

const en = {
  starting: "Starting camera…", allow: "If your phone asks, tap Allow.",
  use: (n: number) => n === 1 ? "Use photo" : `Use ${n} photos`, of: (n: number, all: number) => `${n} of ${all}`,
  light: "Light", turn: "Turn the camera around", readChat: "Read chat", bigger: "Bigger camera",
  full: "10 photos is the most for one issue.", keep: (n: number) => n === 1 ? "Keep the photo?" : `Keep ${n} photos?`, keepThem: "Keep", remove: "Delete",
  taken: (n: number) => n === 1 ? "1 photo taken" : `${n} photos taken`, notTaken: "The photo was not saved. Take it again.",
  photo: (n: number) => `Photo ${n}`, removePhoto: (n: number) => `Remove photo ${n}`,
  blocked: "The camera is blocked", iconStep: "Tap the icon beside the web address.", menuStep: "Tap ⋮, then Site controls, then Permissions.", turnOn: "Turn on Camera, then tap Try again.",
  notAllowedYet: "Tap Try again, then tap Allow.",
  insideApp: "This app does not let us use the camera here.", openOutside: "Open in your browser",
  none: "No camera found", busy: "Another app is using the camera", closeOther: "Close it, then tap Try again.", ended: "The camera stopped",
  tryAgain: "Try again", phone: "Phone camera", choose: "Photos you have",
  paused: "Camera is paused", photos: (n: number) => n === 1 ? "1 photo" : `${n} photos`, open: "Open",
};

export type CameraCopy = typeof en;

const th: CameraCopy = {
  starting: "กำลังเปิดกล้อง…", allow: "ถ้ามือถือถาม ให้แตะอนุญาต",
  use: n => n === 1 ? "ใช้รูปนี้" : `ใช้ ${n} รูป`, of: (n, all) => `${n} จาก ${all}`,
  light: "ไฟ", turn: "สลับกล้อง", readChat: "ดูแชต", bigger: "ขยายกล้อง",
  full: "แนบได้สูงสุด 10 รูปต่อเรื่อง", keep: n => n === 1 ? "เก็บรูปนี้ไหม" : `เก็บ ${n} รูปไหม`, keepThem: "เก็บ", remove: "ลบ",
  taken: n => `ถ่ายแล้ว ${n} รูป`, notTaken: "บันทึกรูปไม่สำเร็จ กรุณาถ่ายใหม่",
  photo: n => `รูปที่ ${n}`, removePhoto: n => `ลบรูปที่ ${n}`,
  blocked: "กล้องถูกปิดไว้", iconStep: "แตะไอคอนข้างที่อยู่เว็บ", menuStep: "แตะ ⋮ แล้วเลือกการควบคุมเว็บไซต์ แล้วเลือกสิทธิ์", turnOn: "เปิดกล้อง แล้วแตะลองอีกครั้ง",
  notAllowedYet: "แตะลองอีกครั้ง แล้วแตะอนุญาต",
  insideApp: "แอปนี้ไม่ให้เราใช้กล้องที่นี่", openOutside: "เปิดในเบราว์เซอร์",
  none: "ไม่พบกล้อง", busy: "แอปอื่นกำลังใช้กล้องอยู่", closeOther: "ปิดแอปนั้น แล้วแตะลองอีกครั้ง", ended: "กล้องหยุดทำงาน",
  tryAgain: "ลองอีกครั้ง", phone: "กล้องมือถือ", choose: "รูปที่มีอยู่",
  paused: "พักกล้องไว้", photos: n => `${n} รูป`, open: "เปิด",
};

export const cameraCopy = { en, th };
export const useCameraCopy = () => useCopy(cameraCopy);
