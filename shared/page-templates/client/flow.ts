/** The boxes stand in lanes and a dot walks from one to the next. */
import { fits, onAnswers } from "./choices";
import { calm, choose, find, findAll, limit, makeSvg, mayStart, onResize, onView, partSetups, place } from "./core";

type FlowRoute = { path: number[]; when?: Record<string, string> };

partSetups.flow = part => {
  const box = find(part, ".flow"), lanes = findAll(box, ".lane"), nodes = findAll<HTMLButtonElement>(box, ".nd"), notes = findAll(part, ".notes>*"), caption = find(part, ".say2"), group = find(part, ".seg");
  const { at: laneOf, routes } = JSON.parse(box.dataset.flow!) as { at: number[]; routes: FlowRoute[] }, buttons = group ? findAll(group, "button") : [];
  const wires = makeSvg("svg", { class: "wires", "aria-hidden": "true" });
  nodes[0].before(wires);
  let route = 0, at = 0, frame = 0, timer = 0, width = 0, wide = false, spots: { x: number; y: number }[] = [];
  const path = () => routes[route].path, halt = () => { cancelAnimationFrame(frame); clearTimeout(timer); };

  /** From one box to the other with round corners. A way back is drawn the other way round, so both lines stay visible. */
  function line(from: number, to: number) {
    const a = spots[from], z = spots[to], r = 14, x = Math.sign(z.x - a.x), y = Math.sign(z.y - a.y);
    if (!x || !y) return `M${a.x} ${a.y}L${z.x} ${z.y}`;
    if (to < from) return wide ? `M${a.x} ${a.y}H${z.x - x * r}Q${z.x} ${a.y} ${z.x} ${a.y + y * r}V${z.y}` : `M${a.x} ${a.y}V${z.y - y * r}Q${a.x} ${z.y} ${a.x + x * r} ${z.y}H${z.x}`;
    if (wide) { const m = (a.x + z.x) / 2; return `M${a.x} ${a.y}H${m - r}Q${m} ${a.y} ${m} ${a.y + y * r}V${z.y - y * r}Q${m} ${z.y} ${m + r} ${z.y}H${z.x}`; }
    const m = z.y - 36;
    return `M${a.x} ${a.y}V${m - r}Q${a.x} ${m} ${a.x + x * r} ${m}H${z.x - x * r}Q${z.x} ${m} ${z.x} ${m + r}V${z.y}`;
  }
  function size() {
    if (!box.clientWidth || box.clientWidth === width) return;
    width = box.clientWidth;
    wide = width >= 600;
    const left = 92, step = wide ? (width - left - 12) / nodes.length : 102, lane = wide ? 112 : width / lanes.length;
    box.style.height = `${wide ? lane * lanes.length : step * nodes.length + 34}px`;
    spots = nodes.map((_node, index) => wide ? { x: left + step * (index + 0.5), y: lane * laneOf[index] + 40 } : { x: lane * (laneOf[index] + 0.5), y: 68 + step * index });
    lanes.forEach((element, index) => place(element, wide ? { left: 0, top: lane * index + 2, width, height: lane - 5 } : { left: lane * index + 2, top: 0, width: lane - 4, height: step * nodes.length + 34 }));
    box.classList.toggle("wide", wide);
    nodes.forEach((element, index) => place(element, { left: spots[index].x, top: spots[index].y, "--w": `${(wide ? step : lane) - 8}px` }));
    paint();
  }
  function paint() {
    const way = path(), here = way[at], lines = new Map<string, { from: number; to: number; lit: boolean }>();
    way.slice(1).forEach((to, index) => { const key = `${way[index]}>${to}`; lines.set(key, { from: way[index], to, lit: index < at || !!lines.get(key)?.lit }); });
    if (width) wires.replaceChildren(...[...lines.values()].sort((a, b) => Number(b.to < b.from) - Number(a.to < a.from)).map(item => makeSvg("path", { d: line(item.from, item.to), class: item.to < item.from ? "back" : item.lit ? "lit" : "" })));
    nodes.forEach((node, index) => {
      node.classList.toggle("now", index === here);
      node.classList.toggle("past", index !== here && way.slice(0, at).includes(index));
      node.disabled = !way.includes(index);
      if (index === here) node.setAttribute("aria-current", "step"); else node.removeAttribute("aria-current");
    });
    const returned = at > 0 && here < way[at - 1];
    caption.replaceChildren(...[...notes[returned ? nodes.length + route : here].childNodes].map(node => node.cloneNode(true)));
  }
  function hop() {
    const way = path();
    if (at >= way.length - 1) return;
    const from = way[at], to = way[at + 1], track = makeSvg("path", { d: line(from, to) }) as SVGPathElement, long = track.getTotalLength(), dot = makeSvg("circle", { r: 10, class: to < from ? "bad" : "" }), started = performance.now();
    wires.append(dot);
    const step = (now: number) => {
      const t = limit((now - started) / 800, 0, 1), point = track.getPointAtLength(long * (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2));
      dot.setAttribute("cx", String(point.x));
      dot.setAttribute("cy", String(point.y));
      if (t < 1) { frame = requestAnimationFrame(step); return; }
      at++;
      paint();
      timer = window.setTimeout(hop, 1500);
    };
    frame = requestAnimationFrame(step);
  }
  function play() {
    halt();
    at = calm() ? path().length - 1 : 0;
    paint();
    if (!calm()) timer = window.setTimeout(hop, 700);
  }
  nodes.forEach((node, index) => node.addEventListener("click", () => { halt(); at = path().indexOf(index); paint(); }));
  buttons.forEach((button, index) => button.addEventListener("click", () => { route = index; choose(group, button); play(); }));
  find(part, ".again").addEventListener("click", play);
  onAnswers(() => {
    buttons.forEach((button, index) => { button.hidden = !fits(routes[index].when); });
    if (fits(routes[route].when)) return;
    halt(); route = 0; at = 0; choose(group, buttons[0]); paint();
  });
  buttons.forEach((button, index) => { button.hidden = !fits(routes[index].when); });
  size();
  onResize(box, size);
  let started = false;
  onView(box, visible => { if (!visible) halt(); else if (!started) { started = true; if (mayStart()) play(); } });
};
