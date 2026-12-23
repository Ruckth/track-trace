/**
 * The live design: the agent's own screens in locked frames, on a phone and a
 * computer. The page plays the case the reader picked, step by step, and follows
 * when the reader presses something in the design itself.
 */
import { answers, fits, isSmall, onAnswers } from "./choices";
import { calm, choose, find, findAll, icon, limit, make, mayStart, onResize, onView, partSetups, place } from "./core";

type Device = "phone" | "computer";
type PlainState = Record<string, string | number | boolean | null>;
type Say = string | Partial<Record<string, string>>;
type Stop = { id: string; note?: Say; set?: PlainState; do?: string[] };
type DesignScreenData = { on: Device; name: Say; note: Say; set?: PlainState; do?: string[]; when?: Record<string, string> };
type DesignData = { size: [number, number]; bar: boolean; /** Its screens were made for one width. */ fixed: boolean; screens: Record<string, DesignScreenData>; routes: { when?: Record<string, string>; path: Stop[] }[]; code: string; css: string; helper: string };
/** A computer screen is drawn at this size, on a phone at a narrower one. */
const WIDE_SCREEN = [960, 620] as const, NARROW_SCREEN = [520, 820] as const;

partSetups.design = part => {
  /** The name of a device, and what its button does. */
  const deviceWords = (device: Device) => findAll(find(part, `[data-device=${device}]`), `span[lang="${document.documentElement.lang}"]`).map(item => item.textContent!);
  const { size: PHONE, bar, fixed, screens, routes, code, css, helper } = JSON.parse(find(part, "script").textContent!) as DesignData;
  const devices = (["phone", "computer"] as const).filter(device => Object.values(screens).some(screen => screen.on === device)), alone = devices.length < 2;
  const live = find(part, ".live"), box = find(live, ".devs"), caption = find(live, ".dcap"), segments = find(live, ".tl2"), list = find(live, ".walk"), strip = find(live, ".strip"), cases = findAll(part, ".sits button");
  const [back, playButton, next, other] = findAll<HTMLButtonElement>(live, ".ctl button");
  let width = 0, route = 0, path: Stop[] = [], at = 0, active: Device = devices[0], state: PlainState & { at?: string } = {}, near = false;
  /** `auto`: it may start by itself. `held`: it was playing when the reader scrolled away. */
  let playing = false, acting = false, sent = false, ended = false, auto = mayStart(), held = false, visible = false;
  let frame = 0, last = 0, left = 0, full = 1, lead = 0, lost = 0;

  const say = (words: Say) => typeof words === "string" ? words : words[document.documentElement.lang] ?? words.th ?? words.en ?? "";
  const here = () => ({ ...screens[path[at].id], ...path[at] });
  const todo = (device: Device) => { const { on, do: names } = here(); return device === on ? names ?? [] : []; };
  /** Every step has one state, wherever the reader came from: all `set` up to it, in order. */
  const stateAt = (index: number) => ({ ...Object.assign({}, ...path.slice(0, index + 1).flatMap(stop => [screens[stop.id].set, stop.set])) as PlainState, at: path[index].id });
  const inScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
  const document_ = (device: Device, still: boolean, start: object) => `<!doctype html><html lang="${document.documentElement.lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><script>(()=>{const page=${inScript({ device, still, start, language: document.documentElement.lang, answers: answers(), on: Object.fromEntries(Object.entries(screens).map(([id, { on }]) => [id, on])) })};${helper}})()</scr` + `ipt><div id="app"></div>${code}<script>begin()</scr` + `ipt>`;
  const makeFrame = (title: string) => { const element = make("iframe") as HTMLIFrameElement; element.setAttribute("sandbox", "allow-scripts"); element.setAttribute("scrolling", "no"); element.title = title; return element; };

  const frames = {} as Record<Device, HTMLIFrameElement>, bodies = {} as Record<Device, HTMLElement>, views = {} as Record<Device, HTMLElement>, swaps = {} as Record<Device, HTMLButtonElement>;
  for (const device of devices) {
    const [title, bigger] = deviceWords(device);
    frames[device] = makeFrame(title);
    views[device] = make("div", "scr", frames[device]);
    // The smaller device beside the active one: a press makes it the big one.
    swaps[device] = make("button", "swap") as HTMLButtonElement;
    swaps[device].type = "button";
    swaps[device].setAttribute("aria-label", bigger);
    swaps[device].addEventListener("click", () => { hand(); active = device; arrange(); });
    bodies[device] = make("div", `dev ${device === "phone" ? `ph${bar ? "" : " plain-top"}` : "pc"}`, views[device], swaps[device]);
  }
  box.append(...[...devices].reverse().map(device => bodies[device]));
  const send = (device: Device, message: object) => frames[device].contentWindow?.postMessage(message, "*");
  const both = (message: object) => devices.forEach(device => send(device, message));

  const fill = (part_: number) => live.style.setProperty("--at", String(calm() ? 1 : part_));
  function label() {
    live.classList.toggle("on", playing);
    const words = findAll(playButton, ":scope>span"), show = playing ? 1 : ended ? 2 : 0;
    words.forEach((word, index) => { word.hidden = index !== show; });
    // A screen reader hears a step when the reader changes it, not while it plays.
    caption.setAttribute("aria-live", playing ? "off" : "polite");
  }
  /** Each step stays as long as its words need. Pause keeps the place. */
  function tick(now: number) {
    if (!playing) return;
    left = Math.max(0, left - Math.min(now - last, 250));
    last = now;
    fill(1 - left / full);
    if (at === path.length - 1) {
      if (!left) { auto = false; ended = true; halt(); return; }
    } else if (!sent && left <= lead) { sent = true; forward(); }
    if (left) frame = requestAnimationFrame(tick);
  }
  function start() {
    if (ended || at === path.length - 1 && left <= 0) { ended = false; go(0); }
    playing = true;
    sent = false;
    label();
    last = performance.now();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  }
  function halt() {
    playing = acting = false;
    clearTimeout(lost);
    cancelAnimationFrame(frame);
    both({ stop: 1 });
    label();
  }
  /** The reader takes over. */
  function hand() { auto = held = false; halt(); }
  const goLater = (ms: number) => { const from = at; clearTimeout(lost); lost = window.setTimeout(() => { if (at === from) go(at + 1); }, ms); };
  /** The design does its whole list and says when it is done. When nothing changed by then, the page goes on by itself. */
  function forward() {
    if (at >= path.length - 1) return;
    const { on, do: names } = here();
    if (names?.length && active === on) { acting = true; send(on, { go: 1 }); goLater(4000 + 3500 * names.length); } else go(at + 1);
  }

  const marks = () => {
    [...segments.children].forEach((bar_, index) => { bar_.className = index < at ? "past" : index === at ? "now" : ""; });
    for (const items of [findAll(strip, ".thm button"), findAll(list, "button")]) items.forEach((item, index) => { if (index === at) item.setAttribute("aria-current", "step"); else item.removeAttribute("aria-current"); });
  };
  function describe() {
    const { on, name, note } = here();
    caption.replaceChildren(make("p", "n", `${at + 1}/${path.length}`, alone ? "" : ` · ${frames[on].title}`), make("p", "do", say(name)), make("p", "note", say(note)));
    return say(name).length + say(note).length;
  }
  function show() {
    const { on, do: names } = here();
    clearTimeout(lost);
    acting = false;
    active = on;
    ended &&= at === path.length - 1;
    const length = describe();
    marks();
    const thumb = findAll(strip, ".thm")[at];
    if (thumb && strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: thumb.offsetLeft - strip.clientWidth / 2 + thumb.offsetWidth / 2, behavior: calm() ? "auto" : "smooth" });
    back.disabled = at === 0;
    next.disabled = at === path.length - 1;
    lead = 1500 * ((names?.length || 1) - 1);
    full = left = Math.max(limit(1500 + 55 * length, 3000, 7000), 1500 + lead);
    sent = false;
    fill(playing ? 0 : 1);
    if (playing) { last = performance.now(); cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); }
    label();
    arrange();
  }
  function go(to: number) {
    at = limit(to, 0, path.length - 1);
    state = stateAt(at);
    devices.forEach(device => send(device, { state, answers: answers(), todo: todo(device) }));
    show();
  }

  /** On a wide screen with one device the steps stand beside it as a list. With two devices small pictures stand below. */
  function overview() {
    segments.replaceChildren(...path.map(() => make("i")));
    if (alone) {
      list.replaceChildren(...path.map((stop, index) => {
        const button = make("button", "", make("i", "num", String(index + 1)), make("span", "", make("b", "", say(screens[stop.id].name)), make("span", "", say(stop.note ?? screens[stop.id].note))), make("i", "pb")) as HTMLButtonElement;
        button.type = "button";
        button.addEventListener("click", () => { hand(); go(index); });
        return make("li", "", button);
      }));
    } else if (near) {
      const high = width >= 900 ? 168 : width >= 600 ? 114 : 132;
      strip.replaceChildren(...path.flatMap((stop, index) => {
        const { on, name } = screens[stop.id], [wide, tall] = on === "phone" ? PHONE : WIDE_SCREEN, zoom = high / tall, picture = makeFrame(say(name));
        picture.tabIndex = -1;
        place(picture, { width: wide, height: tall, transform: `scale(${zoom})` });
        picture.srcdoc = document_(on, true, stateAt(index));
        const small = make("span", "pic", picture), button = make("button") as HTMLButtonElement;
        small.setAttribute("inert", "");
        small.setAttribute("aria-hidden", "true");
        place(small, { width: wide * zoom, height: high });
        button.type = "button";
        button.setAttribute("aria-label", `${index + 1}. ${say(name)}`);
        button.addEventListener("click", () => { hand(); go(index); });
        const item = make("div", `thm ${on === "phone" ? "ph" : "pc"}`, small, make("span", "nm", make("b", "", String(index + 1)), say(name)), button), arrow = make("span", "arr");
        place(item, { "--w": `${wide * zoom}px` });
        arrow.append(icon("chevron-right"));
        return index ? [arrow, item] : [item];
      }));
    }
    marks();
  }
  const possible = (index: number) => routes[index].path.filter(stop => fits(screens[stop.id].when));
  function takeRoute(index: number, to = 0) {
    route = index;
    path = possible(index);
    cases.forEach((button, item) => { button.hidden = !fits(routes[item].when); });
    if (cases.length) choose(cases[0].parentElement!, cases[index]);
    at = limit(to, 0, path.length - 1);
    if (width) overview();
    go(at);
  }

  /** Only our own two frames are heard, and all they can do is show another step. */
  addEventListener("message", event => {
    const device = devices.find(item => frames[item].contentWindow === event.source), message = event.data as { touch?: unknown; end?: unknown; ready?: unknown; next?: unknown; state?: PlainState & { at?: string } } | null;
    if (!device || !message || typeof message !== "object") return;
    if (message.ready) { send(device, { state, answers: answers(), todo: todo(device) }); if (acting) forward(); return; }
    if (message.touch) { hand(); return; }
    if (message.next) { if (!playing) hand(); if (at < path.length - 1) go(at + 1); return; }
    if (message.end) { if (acting) goLater(1300); return; }
    if (!message.state || typeof message.state !== "object") return;
    state = message.state;
    const partner = devices.find(item => item !== device), tellPartner = () => { if (partner) send(partner, { state }); };
    if (path[at].id === state.at) { tellPartner(); return; }
    const findStop = (stops: readonly Stop[], from: number) => { const later = stops.findIndex((stop, index) => index >= from && stop.id === state.at); return later < 0 && from ? stops.findIndex(stop => stop.id === state.at) : later; };
    let to = findStop(path, at + 1);
    if (to < 0) {
      // The reader pressed something that belongs to another case.
      const elsewhere = routes.findIndex((item, index) => fits(item.when) && findStop(possible(index), 0) >= 0);
      if (elsewhere < 0) return;
      hand();
      to = findStop(possible(elsewhere), 0);
      route = elsewhere;
      path = possible(elsewhere);
      choose(cases[0].parentElement!, cases[elsewhere]);
      overview();
    }
    at = to;
    tellPartner();
    devices.forEach(item => send(item, { todo: todo(item) }));
    show();
  });
  onAnswers(screen => {
    hand();
    const index = fits(routes[route].when) ? route : 0, stops = possible(index), wanted = screen === undefined ? -1 : stops.findIndex(stop => stop.id === screen);
    // The screen that shows this choice best can be in the normal case only.
    if (screen !== undefined && wanted < 0) { takeRoute(0, Math.max(0, possible(0).findIndex(stop => stop.id === screen))); return; }
    if (index !== route || stops.length !== path.length || stops.some((stop, at) => stop !== path[at])) { takeRoute(index, wanted < 0 ? 0 : wanted); return; }
    findAll<HTMLIFrameElement>(strip, "iframe").forEach(picture => picture.contentWindow?.postMessage({ answers: answers() }, "*"));
    go(wanted < 0 ? at : wanted);
  });

  /** Where both devices stand, and how large. The active one is the big one. */
  function arrange() {
    if (!width) return;
    const wide = width >= 900, middle = width >= 600, onPhone = active === "phone", [phoneW, phoneH] = PHONE, [pcW, pcH] = middle || fixed ? WIDE_SCREEN : NARROW_SCREEN;
    live.classList.toggle("beside", onPhone);
    if (isSmall()) {
      // The device takes the height there is. A phone leaves room for the words at its side.
      const zoom = onPhone ? Math.min((innerHeight - 34) / phoneH, (width * 0.55) / phoneW) : Math.min((width - 34) / WIDE_SCREEN[0], (innerHeight - 130) / WIDE_SCREEN[1]);
      const [w, h] = onPhone ? PHONE : WIDE_SCREEN, boxWide = onPhone ? w * zoom + 34 : width, boxHigh = onPhone ? innerHeight : h * zoom + 40;
      place(box, { width: boxWide, height: boxHigh });
      findAll(other, "[data-to]").forEach(item => { item.hidden = item.dataset.to === active; });
      devices.forEach(device => { bodies[device].classList.toggle("away", device !== active); });
      put(active, w, h, zoom, [(boxWide - w * zoom - 14) / 2, (boxHigh - h * zoom - (onPhone ? 14 : 33)) / 2]);
      return;
    }
    box.style.removeProperty("width");
    let high: number, phoneZoom: number, pcZoom: number, phoneAt: number[], pcAt: number[];
    if (alone || !middle) {
      phoneZoom = alone && width >= 440 ? Math.min((width - 44) / phoneW, 690 / phoneH, 1) : Math.min((width - 34) / phoneW, limit((innerHeight - 190) / phoneH, 0.62, 1));
      const pcAlone = alone && !frames.phone;
      high = pcAlone ? Math.min(660, (width - 26) * pcH / pcW + 60) : phoneH * phoneZoom + 14 + (middle ? 44 : 22);
      pcZoom = Math.min((width - 26) / pcW, (high - 40) / pcH);
      phoneAt = [(width - phoneW * phoneZoom - 14) / 2, (high - phoneH * phoneZoom - 14) / 2];
      pcAt = [(width - pcW * pcZoom - 14) / 2, (high - pcH * pcZoom - 33) / 2];
      devices.forEach(device => { bodies[device].classList.toggle("away", device !== active); });
      findAll(other, "[data-to]").forEach(item => { item.hidden = item.dataset.to === active; });
    } else {
      devices.forEach(device => bodies[device].classList.remove("away"));
      const scale = wide ? Math.min(1, width / 1120) : width / 728, zooms = wide ? onPhone ? [0.86, 0.66] : [0.5, 0.87] : onPhone ? [0.75, 0.37] : [0.35, 0.67];
      high = (wide ? 668 : 592) * scale;
      // The numbers fit a phone of 340 by 700.
      phoneZoom = zooms[0] * scale * Math.min(340 / phoneW, 700 / phoneH);
      pcZoom = zooms[1] * scale;
      const phoneSize = [phoneW * phoneZoom + 14, phoneH * phoneZoom + 14], pcSize = [pcW * pcZoom + 14, pcH * pcZoom + 33];
      if (wide || onPhone) {
        const gap = (wide ? 44 : 34) * scale, x = (width - phoneSize[0] - gap - pcSize[0]) / 2;
        phoneAt = [x, (high - phoneSize[1]) / 2];
        pcAt = [x + phoneSize[0] + gap, (high - pcSize[1]) / 2];
      } else {
        phoneAt = [16 * scale, high - phoneSize[1] - 16 * scale];
        pcAt = [width - pcSize[0] - 26 * scale, 26 * scale];
      }
    }
    place(box, { height: high });
    if (frames.phone) put("phone", phoneW, phoneH, phoneZoom, phoneAt);
    if (frames.computer) put("computer", pcW, pcH, pcZoom, pcAt);
  }
  function put(device: Device, w: number, h: number, zoom: number, [x, y]: number[]) {
    place(bodies[device], { left: x, top: y });
    place(views[device], { width: w * zoom, height: h * zoom });
    place(frames[device], { width: w, height: h, transform: `scale(${zoom})` });
    bodies[device].classList.toggle("turn", device === active);
    swaps[device].hidden = device === active;
  }
  function resize() {
    const now = isSmall() ? innerWidth : box.clientWidth, old = width;
    if (!now || now === old) return;
    width = now;
    box.classList.add("snap");
    arrange();
    requestAnimationFrame(() => requestAnimationFrame(() => box.classList.remove("snap")));
    if (!old || (old >= 900) !== (now >= 900) || (old >= 600) !== (now >= 600)) overview();
  }

  back.addEventListener("click", () => { hand(); go(at - 1); });
  // A second press while the design is still busy goes on at once.
  next.addEventListener("click", () => { const busy = acting; hand(); if (busy) go(at + 1); else forward(); });
  playButton.addEventListener("click", () => { if (playing) hand(); else { auto = false; start(); } });
  other.addEventListener("click", () => { hand(); active = active === "phone" ? "computer" : "phone"; arrange(); });
  other.hidden = alone;
  live.classList.toggle("one", alone);
  live.classList.toggle("wideonly", alone && !frames.phone);
  cases.forEach((button, index) => button.addEventListener("click", () => { hand(); ended = false; takeRoute(index); if (!calm()) start(); }));

  const load = () => { devices.forEach(device => { frames[device].srcdoc = document_(device, false, stateAt(at)); }); };
  path = possible(0);
  load();
  // The height is right before the page shows, so nothing further down moves or starts too early.
  resize();
  takeRoute(0);
  onResize(box, resize);
  addEventListener("small", () => { box.style.removeProperty("width"); width = 0; resize(); });
  addEventListener("resize", () => { if (isSmall()) { width = innerWidth; arrange(); } });
  // It plays once by itself, when most of it is on the screen. Scrolling away holds it.
  onView(box, seen => {
    visible = seen;
    if (visible && !playing && (auto || held)) { held = false; start(); } else if (!visible && playing) { halt(); held = true; }
  });
  if (!alone) new IntersectionObserver((entries, observer) => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    near = true;
    if (width) overview();
  }, { rootMargin: "400px" }).observe(strip);
  addEventListener("language", () => {
    halt();
    devices.forEach(device => { const [title, bigger] = deviceWords(device); frames[device].title = title; swaps[device].setAttribute("aria-label", bigger); });
    load();
    overview();
    show();
  });
};
