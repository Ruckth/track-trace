/** The stage: one picture, a moving camera and one mark. Guide, Result and Check share it. */
import type { PageMessage } from "../../page-messages";
import { calm, find, icon, inApp, isTall, limit, make, makeSvg, pictureData, place, tellApp, type Box, type Picture } from "./core";
import { deedsOf, type Deed } from "./deeds";

export type Shown = Deed & { say?: string; /** First show the whole picture, then the place. */ cold?: boolean; /** Only show the place: no hand and no motion. */ quiet?: boolean; /** Actions on the same picture that come after this one. */ later?: Deed[] };
type Camera = { k: number; x: number; y: number };

const actIcons: Record<string, string> = {
  tap: "pointer", click: "mouse-pointer-click", type: "keyboard", switch: "toggle-right", check: "square-check-big",
  pick: "circle-check", copy: "copy", attach: "image-plus", scan: "scan-line",
};

export function createStage(root: HTMLElement, onLoad: (name: string) => void = () => {}) {
  const layers = find(root, ".lays"), ring = find(root, ".ring"), extras = find(root, ".fx"), hand = find(root, ".fg"), retry = find<HTMLButtonElement>(root, ".retry");
  const made = new Map<string, HTMLElement>();
  let current: string | undefined;
  let camera: Camera = { k: 1, x: 0, y: 0 };
  let timers: number[] = [];
  const later = (run: () => void, wait: number) => { timers.push(window.setTimeout(run, wait)); };

  function layer(name: string) {
    const known = made.get(name);
    if (known) return known;
    const picture = pictureData[name];
    const image = document.createElement("img");
    image.alt = "";
    image.onload = () => { element.classList.remove("failed"); if (current === name) retry.hidden = true; onLoad(name); };
    image.onerror = () => { element.classList.add("failed"); if (current === name) retry.hidden = false; };
    const element = make("div", `lay${isTall(picture) ? " tall" : ""}`, image);
    place(element, { width: picture.w, height: picture.h });
    image.src = picture.src;
    layers.append(element);
    made.set(name, element);
    return element;
  }
  const again = () => made.forEach((element, name) => {
    if (!element.classList.contains("failed")) return;
    const image = find<HTMLImageElement>(element, "img");
    image.src = "";
    image.src = pictureData[name].src;
  });
  retry.addEventListener("click", () => {
    retry.hidden = true;
    // The address of a page ends after an hour. The app gives it more time first.
    if (inApp) { tellApp({ renew: true }); window.setTimeout(again, 5000); } else again();
  });
  addEventListener("message", event => { if (event.source === parent && (event.data as PageMessage | null)?.renew) again(); });

  function move(element: HTMLElement, to: Camera, slowly: boolean) {
    element.style.transition = slowly ? "" : "none";
    element.style.transform = `translate(${to.x}px,${to.y}px) scale(${to.k})`;
    if (!slowly) void element.offsetWidth;
  }
  const inPixels = (picture: Picture, [left, top, width, height]: Box) => ({ x: left * picture.w / 100, y: top * picture.h / 100, w: width * picture.w / 100, h: height * picture.h / 100 });

  function whole(picture: Picture, width: number, height: number): Camera {
    const margin = isTall(picture) ? 18 : 0;
    const k = Math.min((width - 2 * margin) / picture.w, (height - 2 * margin) / picture.h);
    return { k, x: (width - picture.w * k) / 2, y: (height - picture.h * k) / 2 };
  }

  /** Where the camera stands so the place is large, but its surroundings stay visible. */
  function aim(picture: Picture, spot: Box | undefined, width: number, height: number, split: boolean): Camera {
    if (split) {
      const k = (height - 44) / picture.h;
      return { k, x: width * 0.24 - picture.w * k / 2, y: 22 };
    }
    if (!spot) return whole(picture, width, height);
    const box = inPixels(picture, spot), tall = isTall(picture), small = width < 600 && !tall;
    const base = tall ? width * 0.86 / picture.w : width / picture.w;
    const most = Math.max(base, Math.min(tall ? 1.1 : 1.25, base * (width < 600 ? 3 : 2.1)));
    let k = limit(Math.min(width * 0.84 / box.w, height * 0.5 / box.h), base, most);
    if (small) k = Math.max(k, height / picture.h);
    const wide = small && box.w * k > width;
    if (wide) k = Math.max(k, 0.62);
    const fit = (size: number, view: number, middle: number) => size * k <= view ? (view - size * k) / 2 : limit(view / 2 - middle * k, view - size * k, 0);
    return { k, x: wide ? limit(14 - box.x * k, width - picture.w * k, 0) : fit(picture.w, width, box.x + box.w / 2), y: fit(picture.h, height, box.y + box.h / 2) };
  }
  const onStage = (picture: Picture, spot: Box) => {
    const box = inPixels(picture, spot);
    return { x: box.x * camera.k + camera.x, y: box.y * camera.k + camera.y, w: box.w * camera.k, h: box.h * camera.k };
  };
  type Rect = ReturnType<typeof onStage>;
  const PAD = 4;
  const framed = (rect: Rect) => ({ left: rect.x - PAD, top: rect.y - PAD, width: rect.w + 2 * PAD, height: rect.h + 2 * PAD });

  function press(at: Rect, width: number, height: number, left: number, right: number) {
    if (!hand.style.transform) {
      hand.style.transform = `translate(${width * 0.6}px,${height * 0.8}px)`;
      void hand.offsetWidth;
    }
    const x = at.w > 150 ? left + (right - left) * 0.8 : (left + right) / 2;
    later(() => { hand.classList.add("on"); hand.style.transform = `translate(${x}px,${at.y + at.h / 2}px)`; }, 120);
    later(() => hand.classList.add("down"), 900);
    later(() => hand.classList.remove("down"), 1100);
    later(() => hand.classList.remove("on"), 1700);
  }

  /** A phone picture on a wide screen stands on the left, with a magnifier beside it. */
  function magnifier(picture: Picture, name: string, spot: Box, at: Rect, width: number, height: number, deeds: HTMLElement[]) {
    const box = inPixels(picture, spot), lensWidth = Math.min(width * 0.47, 460);
    const k = limit(Math.min(lensWidth * 0.9 / box.w, height * 0.4 / box.h), camera.k * 1.3, 1.1);
    const lensHeight = limit(box.h * k + 44, 96, height * 0.6);
    const x = width * 0.95 - lensWidth, y = limit(at.y + at.h / 2 - lensHeight / 2, 20, height - lensHeight - 66);
    const image = document.createElement("img");
    image.alt = "";
    image.src = pictureData[name].src;
    const inner = make("div", "lw", image, ...deeds);
    place(inner, { width: picture.w * k, height: picture.h * k, left: lensWidth / 2 - 3 - (box.x + box.w / 2) * k, top: lensHeight / 2 - 3 - (box.y + box.h / 2) * k });
    const lens = make("div", "loupe", inner);
    place(lens, { left: x, top: y, width: lensWidth, height: lensHeight });
    const frame = framed(at), right = frame.left + frame.width;
    extras.prepend(makeSvg("svg", { class: "beam" }, makeSvg("polygon", { points: `${right},${frame.top} ${x},${y + 8} ${x},${y + lensHeight - 8} ${right},${frame.top + frame.height}` })));
    extras.append(lens);
    return { x, y: y + lensHeight + 12 };
  }

  function show(name: string, shown: Shown) {
    const width = root.clientWidth, height = root.clientHeight, picture = pictureData[name];
    if (!width || !picture) return;
    timers.forEach(clearTimeout);
    timers = [];
    const spot = shown.cold ? undefined : shown.spot, tap = shown.act === "tap", tall = isTall(picture);
    hand.classList.remove("down");
    hand.classList.toggle("mouse", !tall);
    if (!tap) hand.classList.remove("on");
    layers.querySelectorAll(".a").forEach(element => element.remove());
    const split = tall && width >= 600, element = layer(name), target = aim(picture, spot, width, height, split), old = current ? pictureData[current] : undefined;
    retry.hidden = !element.classList.contains("failed");
    root.classList.toggle("split", split);
    if (current !== name) {
      move(element, old && old.w === picture.w && old.h === picture.h ? camera : split ? target : whole(picture, width, height), false);
      made.forEach(item => item.classList.toggle("on", item === element));
    }
    const deeds = () => shown.quiet ? [] : [...deedsOf(picture, shown, !spot), ...(shown.later ?? []).flatMap(item => deedsOf(picture, item, true))];
    element.append(...deeds());
    move(element, target, true);
    camera = target;
    current = name;
    extras.replaceChildren();
    if (!spot) { ring.style.opacity = "0"; return; }

    const at = onStage(picture, spot), frame = framed(at);
    const appears = ring.style.opacity !== "1", was = shown.act === "pick" && shown.from && !calm() && !shown.quiet ? onStage(picture, shown.from) : undefined;
    if (appears) ring.style.transition = "opacity .3s .35s";
    place(ring, was ? framed(was) : frame);
    ring.style.opacity = "1";
    if (appears) { void ring.offsetWidth; window.setTimeout(() => { ring.style.transition = ""; }, 700); }
    ring.classList.toggle("fillin", !!was);
    if (was) later(() => place(ring, frame), 900);
    const left = Math.max(at.x, 0), right = Math.min(at.x + at.w, width);
    if (tap && !calm() && !shown.quiet) press(at, width, height, left, right);

    const lens = split ? magnifier(picture, name, spot, at, width, height, deeds()) : undefined;
    if (!shown.say) return;
    const label = make("span", "call", shown.act !== "look" && icon(actIcons[tap && !tall ? "click" : shown.act]), make("span", "", shown.say));
    extras.append(label);
    const labelWidth = label.offsetWidth, labelHeight = label.offsetHeight, below = frame.top + frame.height + 10;
    const y = lens ? lens.y : below + labelHeight < height ? below : frame.top - labelHeight - 10;
    place(label, {
      left: limit(lens ? lens.x : (left + right) / 2 - labelWidth / 2, 8, Math.max(8, width - labelWidth - 8)),
      top: limit(y, 8, height - labelHeight - 8),
    });
  }
  return { root, show, name: () => current, /** Loads a picture before it is needed, without showing it. */ load: (name: string) => { layer(name); } };
}
