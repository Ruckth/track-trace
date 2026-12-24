/** One place on a screen, and the whole screen when somebody presses the picture. It uses the stage of the step player. */
import { find, onResize, type Box } from "./core";
import { createStage } from "./stage";

export type CamView = { p: string; s: Box };
/** The place an element talks about, in the language the reader chose. */
export const viewOf = (element: HTMLElement) => JSON.parse((document.documentElement.lang === "en" && element.dataset.viewEn) || element.dataset.view!) as CamView;

export function createCam(root: HTMLElement) {
  const stage = createStage(find(root, ".stage")), zoom = find(root, ".zoom");
  let view: CamView | undefined, whole = false, width = 0;
  const draw = () => {
    zoom.setAttribute("aria-pressed", String(whole));
    if (view) stage.show(view.p, { act: "look", quiet: true, cold: whole, spot: view.s });
  };
  zoom.addEventListener("click", () => { whole = !whole; draw(); });
  onResize(stage.root, () => {
    const now = stage.root.clientWidth;
    if (!now || now === width) return;
    width = now;
    draw();
  });
  return { root, show(next: CamView) { view = next; whole = false; draw(); } };
}
