import { findAll, onView, partSetups } from "./core";

/** The bars grow once, when they are on the screen. */
partSetups.numbers = part => {
  const bars = findAll(part, ".bx i");
  bars.forEach(bar => bar.classList.add("wait"));
  onView(part, visible => { if (visible) bars.forEach(bar => bar.classList.remove("wait")); });
};
