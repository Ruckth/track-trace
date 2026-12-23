import { useCopy } from "@/lib/i18n";

/** Shown when the browser refuses to copy a reference. Both roles read it. */
const en = {
  copyManual: (shortcut: string) => `Copying is unavailable here. The reference is selected; press ${shortcut} to copy it.`,
  copyManualTouch: "Copying is unavailable here. The reference is selected; touch and hold it to copy.",
};

const th: typeof en = {
  copyManual: shortcut => `คัดลอกอัตโนมัติไม่ได้ เลือกหมายเลขไว้แล้ว กด ${shortcut} เพื่อคัดลอก`,
  copyManualTouch: "คัดลอกอัตโนมัติไม่ได้ เลือกหมายเลขไว้แล้ว แตะค้างเพื่อคัดลอก",
};

export const referenceCopy = { en, th };
export const useReferenceCopy = () => useCopy(referenceCopy);
