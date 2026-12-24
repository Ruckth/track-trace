/** What the reader chose. The design, the diagram and the price follow it. Nothing here is sent anywhere. */
import { find, findAll, partSetups } from "./core";

const choicesPart = find(document, "[data-defaults]"), usual = JSON.parse(choicesPart?.dataset.defaults ?? "{}") as Record<string, string>;
let chosen: Record<string, string> = {};
/** "Not sure" and no answer yet both show the usual way. */
export const answers = (): Record<string, string> => ({ ...usual, ...Object.fromEntries(Object.entries(chosen).filter(([question, answer]) => question in usual && answer !== "unsure")) });
export const fits = (when: Record<string, string> | undefined) => !when || Object.entries(when).every(([question, answer]) => answers()[question] === answer);
/** `show` is the screen of the design that shows this choice best. */
export function setAnswers(next: Record<string, string>, show?: string) {
  chosen = next;
  dispatchEvent(new CustomEvent("answers", { detail: show }));
}
export const onAnswers = (run: (show?: string) => void) => addEventListener("answers", event => run((event as CustomEvent<string | undefined>).detail));

partSetups.decisions = part => {
  part.addEventListener("change", event => {
    const input = event.target as HTMLInputElement, group = input.closest<HTMLElement>("fieldset")!;
    setAnswers({ ...chosen, [group.dataset.question!]: input.value }, group.dataset.show);
  });
  // A page that comes back from the browser's memory can still have its choices.
  chosen = Object.fromEntries(findAll<HTMLInputElement>(part, "input:checked").map(input => [input.closest<HTMLElement>("fieldset")!.dataset.question!, input.value]));
};
