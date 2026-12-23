/** A Check with 22 problems on five screens: 19 fixed, one half fixed and two planned, but only words and places of our own. */
import { readTemplatePage } from "../scripts/ticket/page-template";
import type { PagePicture, PagePictures } from "../shared/page-templates/draw";
import { parsePage, problemLines } from "../shared/page-templates/parse";
import { renderPage } from "../shared/page-templates/render";

type Words = string | { th: string; en: string };
export type Problem = { place: string; kind: string; level: string; status: string; label: Words; problem: Words; fix: Words; before: object; after?: object };

const KINDS = ["correct", "complete", "easy", "same"];
/** Per screen, per kind: the level of each problem. `+` is half fixed, `!` is planned, the others are fixed. */
const TABLE: Record<string, string[][]> = {
  bill: [[], ["medium", "medium"], [], ["small"]],
  topup: [["medium", "serious"], ["small"], ["small"], ["small", "small"]],
  help: [[], [], [], []],
  banner: [[], ["small+", "medium"], ["medium", "small"], []],
  team: [[], ["small"], ["medium!", "serious"], ["small", "small", "small"]],
  acct: [["serious!", "small"], [], [], ["small"]],
};
const NAMES: Record<string, string> = { bill: "Billing", topup: "Top-up", help: "Help", banner: "Banner", team: "Credits", acct: "Payments" };

export function checkContent(change: (items: Problem[]) => Problem[] = items => items) {
  let number = 0;
  const items = Object.entries(TABLE).flatMap(([place, cells]) => cells.flatMap((levels, kind) => levels.map((sign): Problem => {
    const n = ++number, status = sign.endsWith("+") ? "half" : sign.endsWith("!") ? "planned" : "fixed", spot = [5 + n, 10 + 3 * n, 30, 6];
    return {
      place, kind: KINDS[kind], level: sign.replace(/[+!]/, ""), status, label: `Label ${n}`, problem: `Problem number ${n}.`, fix: `Answer number ${n}.`,
      before: { picture: n % 2 ? "pay.avif" : "before.avif", spot }, ...(status === "planned" ? {} : { after: { picture: "slip.avif", spot } }),
    };
  })));
  return {
    template: "check", version: 1, title: "Credits: screen check", summary: "Every credit screen.", date: "2026-12-24",
    parts: [
      { type: "heat", note: "Fixes are in one change.", places: Object.keys(TABLE).map(id => ({ id, name: NAMES[id], who: id === "acct" ? "Accounting" : "Shop" })), kinds: [["correct", "Correct"], ["complete", "Nothing missing"], ["easy", "Easy to use"], ["same", "Always the same"]].map(([id, name]) => ({ id, name })), items: change(items) },
      { type: "checks", heading: "How it was checked", checked: ["Every screen, on a phone."], notChecked: ["A real payment."] },
    ],
  };
}

/** The pictures of the sample Result, which every page of these tests borrows. */
export const samplePictures = readTemplatePage(new URL("../scripts/ticket/examples/result/result.json", import.meta.url).pathname).then(({ pictures }) => pictures);

export async function drawCheck(content: object) {
  const pictures = await samplePictures, parsed = parsePage(content, Object.fromEntries(pictures.map(({ name, width, height }) => [name, { width, height }])));
  if (!parsed.page) throw new Error(problemLines(parsed.problems).join("\n"));
  return renderPage(parsed.page, Object.fromEntries(pictures.map(({ name, file, width, height }): [string, PagePicture] => [name, { src: file, width, height }])) satisfies PagePictures);
}
