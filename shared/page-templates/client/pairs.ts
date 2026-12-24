/** Two sides: a case, one of its facts, and where that stands in both systems. The two cameras stay where they are and move. */
import { createCam, viewOf } from "./cam";
import { findAll, partSetups } from "./core";

partSetups.pairs = part => {
  const picks = findAll(part, ".picks button"), cases = findAll(part, ".case"), cams = findAll(part, ".cam").map(root => createCam(root));
  /** The case, and the fact that was open in each. */
  let at = 0;
  const facts = cases.map(() => 0);
  const only = (items: HTMLElement[], index: number) => items.forEach((item, now) => item.classList.toggle("now", now === index));
  const press = (items: HTMLElement[], index: number) => items.forEach((item, now) => item.setAttribute("aria-pressed", String(now === index)));
  function show() {
    const rows = findAll(cases[at], ".fact");
    press(picks, at);
    only(cases, at);
    press(findAll(cases[at], ".facts button"), facts[at]);
    only(rows, facts[at]);
    findAll(rows[facts[at]], ".half").forEach((side, index) => {
      cams[index].root.hidden = !side.dataset.view;
      if (side.dataset.view) cams[index].show(viewOf(side));
    });
  }
  picks.forEach((pick, index) => pick.addEventListener("click", () => { at = index; show(); }));
  cases.forEach((item, index) => findAll(item, ".facts button").forEach((button, fact) => button.addEventListener("click", () => { facts[index] = fact; show(); })));
  addEventListener("language", show);
  show();
};
