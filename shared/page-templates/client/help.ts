/** Questions and answers. One is open at a time, and the question under the finger never moves. */
import { createCam, viewOf } from "./cam";
import { find, findAll, onResize, partSetups } from "./core";

partSetups.help = part => {
  const list = find(part, ".ifs"), asks = findAll(part, ".ask button"), answers = findAll(part, ".then"), camera = find(part, ".cam"), cam = camera && createCam(camera);
  /** The open one, or -1. */
  let at = 0;
  const beside = () => getComputedStyle(list).gridTemplateColumns.includes(" ");
  function show(to: number) {
    at = to;
    asks.forEach((ask, index) => ask.setAttribute("aria-expanded", String(index === at)));
    answers.forEach((answer, index) => answer.classList.toggle("now", index === at));
    const answer = answers[at];
    if (!answer?.dataset.view) return;
    find(answer, ".pic").append(camera);
    cam.show(viewOf(answer));
  }
  asks.forEach((ask, index) => {
    ask.addEventListener("click", () => {
      const top = ask.getBoundingClientRect().top;
      // Beside the list one answer always shows; under its question it can close again.
      show(index === at && !beside() ? -1 : index);
      scrollBy(0, ask.getBoundingClientRect().top - top);
    });
    ask.addEventListener("keydown", event => {
      const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: asks.length - 1 }[event.key];
      if (to === undefined || !asks[to]) return;
      event.preventDefault();
      asks[to].focus();
    });
  });
  onResize(list, () => { if (at < 0 && beside()) show(0); });
  addEventListener("language", () => show(at));
  show(0);
};
