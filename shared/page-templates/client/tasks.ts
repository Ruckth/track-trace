/** Shares a message: the button of a task opens the sheet with the apps it can go to. */
import { appLink, canShareWithDevice, shareWithDevice } from "./apps";
import { find, findAll, partSetups, wordsOf } from "./core";

/**
 * The new way to copy is refused inside the app's locked frame, so this is the old one. While
 * the sheet is open nothing outside of it can be selected, so the box goes inside.
 */
function copyText(text: string, inside: Element) {
  const box = document.createElement("textarea");
  box.value = text;
  // Large enough that a phone does not zoom in, and never seen.
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
  inside.append(box);
  box.focus({ preventScroll: true });
  box.setSelectionRange(0, text.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
  }
}

partSetups.tasks = part => {
  const sheet = find<HTMLDialogElement>(part, ".sheet");
  const shown = find(sheet, ".msg"), copy = find(sheet, "[data-app=copy]"), more = find(sheet, "[data-app=more]");
  const say = (copied?: boolean) => {
    find(sheet, ".said .yes").hidden = copied !== true;
    find(sheet, ".said .no").hidden = copied !== false;
    // Then the person does it: the message is selected.
    if (copied === false) getSelection()?.selectAllChildren(shown);
  };
  for (const button of findAll(part, ".share")) button.addEventListener("click", () => {
    const card = button.closest(".card")!;
    for (const name of [".to", ".msg"]) find(sheet, name).replaceChildren(...find(card, name).cloneNode(true).childNodes);
    const text = wordsOf(shown);
    more.hidden = !canShareWithDevice({ text });
    for (const [app, link] of Object.entries(appLink)) find<HTMLAnchorElement>(sheet, `[data-app=${app}]`).href = link(text);
    say();
    sheet.showModal();
    // Otherwise the first app has the focus, and on an iPhone it looks chosen.
    sheet.focus();
  });
  copy.addEventListener("click", () => {
    const done = copyText(wordsOf(shown), sheet);
    copy.focus({ preventScroll: true });
    say(done);
  });
  more.addEventListener("click", () => {
    say();
    void shareWithDevice({ text: wordsOf(shown) }, () => say(false));
  });
  find(sheet, ".sq").addEventListener("click", () => sheet.close());
  // Beside the sheet. A press on its own edge is also a press on `sheet`, so the place decides.
  sheet.addEventListener("click", event => {
    const box = sheet.getBoundingClientRect();
    if (event.target === sheet && event.detail && (event.clientY < box.top || event.clientY > box.bottom || event.clientX < box.left || event.clientX > box.right)) sheet.close();
  });
};
