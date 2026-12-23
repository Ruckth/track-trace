/** One stage at a time: what somebody can do after it, and when it is done. */
import { find, findAll, partSetups } from "./core";

partSetups.stages = part => {
  const path = find(part, ".path"), buttons = findAll(path, "button"), details = findAll(part, ".gets>*");
  const go = (to: number) => {
    path.style.setProperty("--at", String(to / (buttons.length - 1)));
    buttons.forEach((button, index) => { button.classList.toggle("past", index < to); button.setAttribute("aria-pressed", String(index === to)); });
    details.forEach((detail, index) => detail.classList.toggle("now", index === to));
  };
  buttons.forEach((button, index) => button.addEventListener("click", () => go(index)));
  go(0);
};
