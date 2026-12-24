/** Copies a message for somebody. Everything else on this part is there without a script. */
import { find, findAll, partSetups, wordsOf } from "./core";

/** The new way to copy is refused inside the app's locked frame, so this is the old one. It works in every browser. */
function copyText(text: string) {
  const box = document.createElement("textarea");
  box.value = text;
  // Large enough that a phone does not zoom in, and never seen.
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
  document.body.append(box);
  box.focus({ preventScroll: true });
  box.setSelectionRange(0, text.length);
  const done = document.execCommand("copy");
  box.remove();
  return done;
}

partSetups.tasks = part => {
  for (const button of findAll(part, ".copy")) button.addEventListener("click", () => {
    const card = button.closest<HTMLElement>(".card")!, text = find(card, ".msg"), done = copyText(wordsOf(text));
    button.focus({ preventScroll: true });
    find(card, ".said .yes").hidden = !done;
    find(card, ".said .no").hidden = done;
    if (done) return;
    // Then the person does it: the message is open and selected.
    find<HTMLDetailsElement>(card, "details").open = true;
    getSelection()?.selectAllChildren(text);
  });
};
