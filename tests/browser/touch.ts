import type { Locator } from "playwright";

export type TouchBox = { name: string; tag: string; x: number; y: number; width: number; height: number; drawnWidth: number; drawnHeight: number };

/**
 * What a finger can hit, which can be more than what is drawn: the label around a
 * checkbox, and the area that a control's ::after adds around it. It runs in the page,
 * so it uses nothing from outside and names no inner function (the test compiler would add a helper to it).
 */
function measure(elements: Element[]): TouchBox[] {
  return elements.filter(element => element.getClientRects().length > 0 && element.getBoundingClientRect().width > 1).map(element => {
    const control = element.closest("[data-slot=choice]") ?? (element.matches("input[type=checkbox], input[type=radio]") ? element.closest("label") : null) ?? element;
    const drawn = control.getBoundingClientRect(), after = getComputedStyle(control, "::after");
    let [left, top, right, bottom] = [drawn.left, drawn.top, drawn.right, drawn.bottom];
    if (after.content !== "none" && after.position === "absolute"
      // A disabled button takes no touch at all, and its ::after inherits that.
      && (after.pointerEvents !== "none" || getComputedStyle(control).pointerEvents === "none")) {
      // Offsets count from inside the border of the box that ::after is placed in.
      const parent = getComputedStyle(control).position === "static" ? (control as HTMLElement).offsetParent ?? control : control;
      const around = parent.getBoundingClientRect(), edges = getComputedStyle(parent);
      left = Math.min(left, around.left + parseFloat(edges.borderLeftWidth) + (parseFloat(after.left) || 0));
      top = Math.min(top, around.top + parseFloat(edges.borderTopWidth) + (parseFloat(after.top) || 0));
      right = Math.max(right, around.right - parseFloat(edges.borderRightWidth) - (parseFloat(after.right) || 0));
      bottom = Math.max(bottom, around.bottom - parseFloat(edges.borderBottomWidth) - (parseFloat(after.bottom) || 0));
    }
    return { name: element.getAttribute("aria-label") || element.textContent?.trim().slice(0, 60) || element.tagName, tag: element.tagName,
      x: left, y: top, width: Math.round((right - left) * 10) / 10, height: Math.round((bottom - top) * 10) / 10, drawnWidth: drawn.width, drawnHeight: drawn.height };
  });
}

export const touchBoxes = (controls: Locator) => controls.evaluateAll(measure);
export const touchBox = async (control: Locator) => {
  await control.waitFor();
  return (await touchBoxes(control))[0];
};
