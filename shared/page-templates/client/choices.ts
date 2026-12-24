/** What the reader chose. The design, the diagram and the price follow it. Nothing here is sent anywhere. */
import type { PageShow } from "../../page-messages";
import { calm, find, findAll, inApp, partSetups } from "./core";

const choicesPart = find(document, "[data-defaults]"), usual = JSON.parse(choicesPart?.dataset.defaults ?? "{}") as Record<string, string>;
let chosen: Record<string, string> = {}, extras: string[] | undefined;
/** "Not sure" and no answer yet both show the usual way. */
export const answers = (): Record<string, string> => ({ ...usual, ...Object.fromEntries(Object.entries(chosen).filter(([question, answer]) => question in usual && answer !== "unsure")) });
export const fits = (when: Record<string, string> | undefined) => !when || Object.entries(when).every(([question, answer]) => answers()[question] === answer);
/** `show` is the screen of the design that shows this choice best. */
export function setAnswers(next: Record<string, string>, show?: string) {
  chosen = next;
  dispatchEvent(new CustomEvent("answers", { detail: show }));
}
export const onAnswers = (run: (show?: string) => void) => addEventListener("answers", event => run((event as CustomEvent<string | undefined>).detail));

/** The app asks the questions itself. */
export const isAsked = () => document.documentElement.classList.contains("asked");
/** The price rows the app says are on, or undefined for the usual ones. */
export const chosenExtras = () => extras;
/** The small view above a question on a phone, where only the design has room. */
export const isSmall = () => document.documentElement.classList.contains("small");

let toldBefore = "";
if (inApp) addEventListener("message", event => {
  const told = event.data as PageShow | null, text = JSON.stringify(told);
  if (event.source !== parent || told?.page !== 1 || !told.answers || text === toldBefore) return;
  toldBefore = text;
  const [design, money] = ["design", "money"].map(part => find(document, `[data-part=${part}]`)), prices = told.look === "extras", about = prices ? money : design;
  const { classList } = document.documentElement, small = isSmall(), question = told.look && find(document, `[data-question="${CSS.escape(told.look)}"]`), changed = JSON.stringify([told.answers, told.extras]) !== JSON.stringify([chosen, extras]);
  classList.add("asked");
  classList.toggle("small", !!told.small && !!about);
  classList.toggle("prices", prices);
  if (small !== isSmall()) dispatchEvent(new Event("small"));
  extras = told.extras;
  // Opened only to look at it, the design keeps playing.
  if (changed || told.look) setAnswers(told.answers, question ? question.dataset.show : undefined);
  if (told.look && !isSmall()) about?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
});

partSetups.decisions = part => {
  part.addEventListener("change", event => {
    const input = event.target as HTMLInputElement, group = input.closest<HTMLElement>("fieldset")!;
    setAnswers({ ...chosen, [group.dataset.question!]: input.value }, group.dataset.show);
  });
  // A page that comes back from the browser's memory can still have its choices.
  chosen = Object.fromEntries(findAll<HTMLInputElement>(part, "input:checked").map(input => [input.closest<HTMLElement>("fieldset")!.dataset.question!, input.value]));
};
