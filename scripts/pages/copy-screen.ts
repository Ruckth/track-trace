/**
 * Runs inside the app's page. Reads what every visible element looks like and
 * writes it again as plain HTML with a few shared classes. Only styles that
 * differ from what a design file has by itself are kept.
 *
 * One function without outside names: Playwright sends its text to the page.
 */
export type CopiedPicture = { src: string; width: number; height: number };
export type CopiedScreen = { html: string; css: string; names: string[]; pictures: CopiedPicture[] };

export function copyScreen(start: Element, { letter, base }: { letter: string; base: string }): CopiedScreen {
  const helper = document.createElement("iframe");
  helper.style.cssText = "position:fixed;width:390px;height:844px;left:-9999px;top:0";
  document.body.append(helper);
  const other = helper.contentDocument!;
  other.head.innerHTML = "<style></style>";
  other.head.firstElementChild!.textContent = base;

  type Styles = Map<string, string>;
  const read = (element: Element): Styles => new Map([...(element as HTMLElement).computedStyleMap()].map(([name, values]) => [name, [...values as Iterable<CSSStyleValue>].map(String).join(", ")]));
  const defaults = new Map<string, Styles>();
  function plain(tag: string) {
    let found = defaults.get(tag);
    if (!found) {
      const element = tag.startsWith("svg:") ? other.createElementNS("http://www.w3.org/2000/svg", tag.slice(4)) : other.createElement(tag);
      const inside = tag.startsWith("svg:") && tag !== "svg:svg" ? other.body.appendChild(other.createElementNS("http://www.w3.org/2000/svg", "svg")) : other.body;
      inside.append(element);
      defaults.set(tag, found = read(element));
      (inside === other.body ? element : inside).remove();
    }
    return found;
  }

  const HANDED_DOWN = new Set("color,color-scheme,direction,font-family,font-size,font-style,font-weight,line-height,letter-spacing,text-align,text-indent,text-transform,white-space-collapse,text-wrap-mode,text-wrap-style,visibility,list-style-type,list-style-position,font-variant-numeric,fill,stroke,stroke-width,stroke-linecap,stroke-linejoin,stroke-dasharray,word-break,overflow-wrap,border-collapse,border-spacing".split(","));
  const LEFT_OUT = /^(--|-webkit-(?!line-clamp)|animation|transition|will-change|cursor|caret|outline|scroll|overscroll|touch-action|user-select|pointer-events|perspective|inline-size|block-size|(min|max)-(inline|block)|inset-|(margin|padding)-(inline|block)|border-(inline|block|start|end)|overflow-(inline|block|anchor|clip)|contain|container|transform-origin|column-rule|row-rule|rule|view-|timeline|anchor|position-(try|anchor|area|visibility)|font-(variation|feature|optical|kerning|stretch|synth|size-adjust|palette|language|variant-(?!numeric))|text-(rendering|size|emphasis|decoration-color|box|spacing|underline|anchor|orientation|combine)|unicode|tab-size|interpolate|corner|forced|field-sizing|math|speak|zoom|color-(interpolation|rendering)|image-|shape|ruby|quotes|orphans|widows|page|break|hyphen|line-break|buffered|dynamic|baseline|alignment|dominant|marker|paint|vector|mask-|flood|lighting|stop-|clip-rule|fill-(rule|opacity)|stroke-(miter|dashoffset|opacity)|cx|cy|r$|rx|ry|x$|y$|d$|offset|initial-letter|reading|interactivity|object-view|app-region|origin-trial)/;
  const short = (value: string) => value.replace(/-?\d+\.\d{3,}(?=[a-z%, )]|$)/g, number => String(Math.round(Number(number) * 100) / 100));
  const pictures: CopiedPicture[] = [], pictureOf = (src: string, box: DOMRect) => { let at = pictures.findIndex(picture => picture.src === src); if (at < 0) at = pictures.push({ src, width: box.width, height: box.height }) - 1; return `{{${at}}}`; };

  /** Four sides that are the same become one line. */
  function shorter(styles: Styles) {
    const SIDES = ["top", "right", "bottom", "left"], together = (names: string[], short_: string, missing?: string) => {
      const values = names.map(name => styles.get(name) ?? missing);
      if (!names.some(name => styles.has(name)) || values.some(value => value === undefined)) return;
      if (missing === undefined && values.some(value => value !== values[0])) return;
      names.forEach(name => styles.delete(name));
      const [top, right, bottom, left] = values;
      styles.set(short_, values.every(value => value === top) ? top! : top === bottom && right === left ? `${top} ${right}` : values.join(" "));
    };
    for (const name of ["margin", "padding"]) together(SIDES.map(side => `${name}-${side}`), name, "0px");
    for (const kind of ["width", "style", "color"]) together(SIDES.map(side => `border-${side}-${kind}`), `border-${kind}`);
    if (["width", "style", "color"].every(kind => styles.has(`border-${kind}`))) { styles.set("border", ["width", "style", "color"].map(kind => styles.get(`border-${kind}`)).join(" ")); for (const kind of ["width", "style", "color"]) styles.delete(`border-${kind}`); }
    together(["top-left", "top-right", "bottom-right", "bottom-left"].map(corner => `border-${corner}-radius`), "border-radius");
    together(SIDES, "inset");
    together(["row-gap", "column-gap"], "gap");
    together(["overflow-x", "overflow-y"], "overflow");
    return [...styles].map(([name, value]) => `${name}:${value}`).join(";");
  }
  function wanted(all: Styles, own: Styles, above: Styles | undefined, box: DOMRect) {
    const kept: Styles = new Map(), div = plain("div");
    for (const [name, raw] of all) {
      if (LEFT_OUT.test(name)) continue;
      // Something handed down is written only where it changes, unless this kind of element has its own.
      const handed = HANDED_DOWN.has(name) && own.get(name) === div.get(name);
      if (handed && above ? above.get(name) === raw : own.get(name) === raw) continue;
      if (/^border-.*-(color|style)$/.test(name) && /^0/.test(all.get(name.replace(/color|style/, "width")) ?? "")) continue;
      if (/^border-.*-width$/.test(name) && /^0/.test(raw) && own.get(name.replace("width", "style")) === "none") continue;
      // With two pictures behind something, each value is there twice.
      if (/^background-/.test(name) && raw.split(", ").every(value => value === own.get(name))) continue;
      if (/^(top|right|bottom|left|z-index)$/.test(name) && all.get("position") === "static") continue;
      if (/^background-(position|size|repeat|origin|clip|attachment)/.test(name) && all.get("background-image") === "none" && all.get("background-clip") !== "text") continue;
      // The browser writes a large number in a way no style may have.
      if (name === "z-index" && /e/.test(raw)) { kept.set(name, String(Number(raw))); continue; }
      kept.set(name, short(raw.replace(/url\("([^"]+)"\)/g, (whole, src: string) => src.startsWith("data:") && src.length < 1500 ? whole : `url(${pictureOf(src, box)})`)));
    }
    if (kept.has("-webkit-line-clamp") && kept.get("-webkit-line-clamp") !== "none") { kept.set("display", "-webkit-box"); kept.set("-webkit-box-orient", "vertical"); }
    return kept;
  }

  const classes = new Map<string, string>(), named = (styles: string) => {
    if (!styles) return "";
    if (!classes.has(styles)) classes.set(styles, letter + classes.size.toString(36));
    return ` class="${classes.get(styles)}"`;
  };
  const escape = (text: string) => text.replace(/[&<>"]/g, sign => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
  const KEEP = ["type", "value", "placeholder", "checked", "disabled", "role", "aria-label", "aria-pressed", "aria-selected", "aria-checked", "aria-current", "alt", "rows", "maxlength"];
  const KEEP_SHAPE = ["fill-rule", "clip-rule", "viewBox", "d", "cx", "cy", "r", "x", "y", "x1", "x2", "y1", "y2", "rx", "ry", "points", "width", "height", "href", "id", "offset", "transform", "preserveAspectRatio", "gradientUnits", "stop-color", "clip-path", "mask"];
  const ANOTHER: Record<string, string> = { details: "div", summary: "div", form: "div", dialog: "div", video: "div", canvas: "div", iframe: "div", body: "div", main: "div", section: "div", article: "div", header: "div", footer: "div", nav: "div", aside: "div", fieldset: "div", legend: "div", figure: "div" };
  const PRESSED = "a[href],button,summary,input:not([type=hidden]),select,textarea,[role=button],[role=switch],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option]";
  const names: string[] = [];
  function nameOf(element: Element) {
    const field = element as HTMLInputElement;
    // The words people read come first, the same as in `page names`. An icon has only its name.
    const read = element.matches("input,select,textarea") ? field.labels?.[0]?.innerText : (element as HTMLElement).innerText, own = /\p{L}{2}/u.test(read ?? "") ? read : element.getAttribute("aria-label");
    const words = (own || field.placeholder || field.name || field.type || element.localName).replace(/[:"\s]+/g, " ").trim().slice(0, 40).trim() || element.localName;
    let name = words;
    for (let again = 2; names.includes(name); again++) name = `${words} ${again}`;
    names.push(name);
    return name;
  }
  /** A long list keeps what is on the screen, and three rows at least. */
  function rows(element: Element) {
    const all = [...element.children], kinds = new Map<string, number>();
    for (const child of all) { const kind = `${child.localName} ${child.className}`; kinds.set(kind, (kinds.get(kind) ?? 0) + 1); }
    const seen = new Map<string, number>();
    return new Set(all.filter(child => {
      const kind = `${child.localName} ${child.className}`, at = (seen.get(kind) ?? 0) + 1;
      seen.set(kind, at);
      return kinds.get(kind)! > 6 && at > 3 && child.localName !== "path" && child.getBoundingClientRect().top > innerHeight + 40;
    }));
  }

  function walk(element: Element, above: Styles | undefined): string {
    if (element === helper || ["script", "style", "noscript", "link", "template", "meta", "title"].includes(element.localName)) return "";
    const all = read(element), shape = element.namespaceURI?.endsWith("svg") ?? false, box = element.getBoundingClientRect();
    if (all.get("display") === "none") return "";
    // Words only a screen reader hears are not part of a picture.
    if (!shape && box.width <= 1 && box.height <= 1 && all.get("position") === "absolute") return "";
    const tag = shape ? element.localName : ANOTHER[element.localName] ?? element.localName, own = plain(shape ? `svg:${tag}` : tag);
    const styles = wanted(all, own, above, box), input = element as HTMLInputElement;
    if (["video", "canvas", "iframe"].includes(element.localName)) { styles.set("background", "#e5e7eb"); styles.set("width", `${Math.round(box.width)}px`); styles.set("height", `${Math.round(box.height)}px`); }
    if (element === document.body) {
      styles.set("min-height", "100%");
      styles.delete("height");
      // A picture behind everything stays in front of the page's own colour.
      styles.set("isolation", "isolate");
      const page = read(document.documentElement);
      for (const name of ["background-color", "background-image", "background-size", "background-position-x", "background-position-y", "background-repeat"]) {
        if (!styles.has("background-image") && all.get("background-color") === "rgba(0, 0, 0, 0)" && page.get(name)) styles.set(name, page.get(name)!.replace(/url\("([^"]+)"\)/g, (_whole, src: string) => `url(${pictureOf(src, box)})`));
      }
    }
    if (element.matches("input,textarea") && input.placeholder) styles.set("--ph", short(getComputedStyle(element, "::placeholder").color));
    let attributes = (shape ? KEEP_SHAPE : KEEP).filter(name => element.hasAttribute(name)).map(name => ` ${name}="${escape(element.getAttribute(name)!)}"`).join("");
    if (element.matches("input:not([type=checkbox],[type=radio],[type=file])") && input.value && !element.hasAttribute("value")) attributes += ` value="${escape(input.value)}"`;
    if (element.matches("input") && input.checked && !element.hasAttribute("checked")) attributes += " checked";
    if (tag === "img") attributes += ` src="${pictureOf((element as HTMLImageElement).currentSrc, box)}"`;
    if (element.matches(PRESSED)) attributes += ` data-a="${escape(nameOf(element))}"`;
    const around = (side: "::before" | "::after") => {
      const now = getComputedStyle(element, side);
      if (shape || now.content === "none" || now.content === "normal" || now.display === "none") return "";
      const copy: Styles = new Map([...now].map(name => [name, now.getPropertyValue(name)] as const));
      const kept = wanted(copy, plain("span"), all, box);
      return `<i${named(shorter(kept))}>${now.content.startsWith('"') ? escape(now.content.slice(1, -1)) : ""}</i>`;
    };
    const before = around("::before");
    const back = element.matches("dialog:modal") ? getComputedStyle(element, "::backdrop").backgroundColor : undefined;
    if (back) styles.set("z-index", "50");
    const cut = shape ? new Set<Element>() : rows(element);
    const inside = element.localName === "textarea" ? escape(input.value) : [...element.childNodes].map(node => node.nodeType === Node.TEXT_NODE ? node.nodeValue!.trim() ? escape(node.nodeValue!.replace(/\s+/g, " ")) : /\S/.test(node.nodeValue!) ? "" : node.previousSibling && node.nextSibling && all.get("display") === "block" ? " " : "" : node instanceof Element && !cut.has(node) ? walk(node, all) : "").join("");
    const open = `${back ? `<div style="position:fixed;inset:0;background:${back};z-index:49"></div>` : ""}<${tag}${named(shorter(styles))}${attributes}>`;
    return ["input", "img", "br", "hr"].includes(tag) ? open : `${open}${before}${inside}${around("::after")}</${tag}>`;
  }
  let html = walk(start, undefined);
  // One part stands in the middle of its page's own colour.
  if (start !== document.body) html = `<div style="min-height:100%;padding:16px;background:${getComputedStyle(document.body).backgroundColor};color:${getComputedStyle(start).color};font:${getComputedStyle(start).font.replace(/"/g, "'")}">${html}</div>`;
  helper.remove();
  return { html, css: [...classes].map(([styles, name]) => `.${name}{${styles}}`).join("\n"), names, pictures };
}
