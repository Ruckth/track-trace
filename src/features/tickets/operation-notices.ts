import type { ExternalToast } from "sonner";
import type { StatusReward } from "../../../shared/shop-contracts";
import type { RewardCopy } from "../shop/reward-copy";
import { rewardLine } from "../shop/reward-line";
import { forgetAnswers } from "../questions/answers-given";
import { forgetChange, forgetChanges, rememberChange } from "./last-change";
import type { OperationMessage, OperationNotices, StatusDetail } from "./operations";

/** Reads the signed-in staff member's own shop reward for one status transition. */
export type RewardNotices = {
  read: (detail: StatusDetail) => Promise<StatusReward | null>;
  copy: RewardCopy;
  openShop: () => void;
};

/** The sonner calls the notices make; tests pass a recorder. */
export type Toaster = {
  success: (title: string, options?: ExternalToast) => unknown;
  error: (title: string) => unknown;
};

/** How long a notice offers its Undo: long enough to read it, notice the slip and reach the button. */
export const UNDO_MS = 10_000;

let epoch = 0;
/**
 * Closes every toast for a Project switch or sign-out, for good: work started before this call
 * (a reward read, an Undo still in flight) never shows a notice afterwards. The toasts on screen
 * go at once instead of fading over the next Project (`[data-cleared]` in index.css); a timeout,
 * swipe or close button still animates.
 */
export function dismissNotices(toaster: { dismiss: () => unknown }, page: Pick<ParentNode, "querySelectorAll"> | undefined = globalThis.document) {
  epoch++;
  forgetChanges();
  forgetAnswers();
  page?.querySelectorAll<HTMLElement>("[data-sonner-toast]").forEach(toast => { toast.dataset.cleared = ""; });
  toaster.dismiss();
}
/** A check that stays true until the next `dismissNotices`. Take it before work that ends in a toast. */
export const currentNotices = () => {
  const born = epoch;
  return () => epoch === born;
};

export type NoticeWords = { message: (message: OperationMessage) => string; undo: string; failure: (error: unknown) => string };

// One toast per transition, so a late reward never lands on another change's notice.
export const statusToastId = (detail: StatusDetail) => `ticket-status-${detail.ticketId}-${detail.version}`;

const readLine = (reward: RewardNotices, detail: StatusDetail) =>
  reward.read(detail).then(result => rewardLine(result, reward.copy), () => null);

/**
 * Success notices with an Undo bound to the exact change that produced them. A status change can
 * also be taken back from the open Ticket for as long as it is the latest one (`last-change.ts`), and
 * gets its shop reward line when the read returns, but only while its toast is still showing:
 * a toast that was dismissed, closed itself or was undone is never brought back. After Undo,
 * a reversal for the recipient appears as its own "Status undone" toast. Nothing from a notice,
 * or from a write still saving, shows after `dismissNotices`.
 */
export function createOperationNotices(toaster: Toaster, words: NoticeWords, reward?: RewardNotices): OperationNotices {
  return {
    current: currentNotices,
    success: (message, reference, undo, detail) => {
      const title = `${reference} · ${words.message(message)}`;
      const live = currentNotices();
      const late = () => !live();
      let showing = true;
      const end = () => { showing = false; };
      const takeBack = undo && (() => {
        end();
        if (detail) forgetChange(detail.ticketId, detail.version);
        return undo().then(after => {
          if (!reward || !detail || !after) return;
          const undone = { ticketId: detail.ticketId, version: after.version };
          void readLine(reward, undone).then(line => {
            if (line && !late()) toaster.success(`${reference} · ${reward.copy.statusUndone}`, { id: statusToastId(undone), description: line.text });
          });
        }, error => { if (!late()) toaster.error(`${reference} · ${words.failure(error)}`); });
      });
      const options: ExternalToast = {
        id: detail && statusToastId(detail), onDismiss: end, onAutoClose: end,
        ...(takeBack && { duration: UNDO_MS, action: { label: words.undo, onClick: () => void takeBack() } }),
      };
      toaster.success(title, options);
      if (takeBack && detail) rememberChange(detail.ticketId, { kind: "status", version: detail.version, undo: takeBack });
      if (!reward || !detail) return;
      void readLine(reward, detail).then(line => {
        if (!line || !showing || late()) return;
        toaster.success(title, { ...options, description: line.text,
          cancel: line.seeShop ? { label: reward.copy.seeShop, onClick: reward.openShop } : undefined });
      });
    },
  };
}
