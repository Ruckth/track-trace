/** Shows once what goes from one box to the other. After that the two buttons do it. */
import { calm, choose, find, findAll, limit, mayStart, onResize, onView, partSetups } from "./core";

partSetups.merge = part => {
  const box = find(part, ".mvs"), items = findAll(box, ".mv"), lists = findAll(box, "ul"), buttons = findAll(part, ".seg button");
  let after = false, once = mayStart(), width = 0, timer = 0;
  const lay = (moved: boolean) => { lists[moved ? 1 : 0].append(...items); box.classList.toggle("after", moved); };
  function show(moved: boolean) {
    if (moved === after) return;
    after = moved;
    choose(buttons[0].parentElement!, buttons[moved ? 1 : 0]);
    const was = items.map(item => item.getBoundingClientRect());
    lay(moved);
    if (calm()) return;
    items.forEach((item, index) => {
      const now = item.getBoundingClientRect();
      item.animate([{ transform: `translate(${was[index].left - now.left}px,${was[index].top - now.top}px)` }, { transform: "none" }], { duration: 800, delay: limit(index, 0, 5) * 160, easing: "cubic-bezier(.4,.1,.2,1)", fill: "backwards" });
    });
  }
  buttons.forEach((button, index) => button.addEventListener("click", () => { once = false; show(index === 1); }));
  /** Room for both, so nothing below jumps. */
  const room = () => {
    if (!box.clientWidth || box.clientWidth === width) return;
    width = box.clientWidth;
    box.style.minHeight = "";
    lay(!after);
    const other = box.offsetHeight;
    lay(after);
    box.style.minHeight = `${Math.max(other, box.offsetHeight)}px`;
  };
  room();
  onResize(box, room);
  addEventListener("language", () => { width = 0; room(); });
  onView(box, visible => {
    clearTimeout(timer);
    if (visible && once) timer = window.setTimeout(() => { if (once) { once = false; show(true); } }, 1300);
  });
};
