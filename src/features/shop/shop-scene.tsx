import "./shop-scene.css";
import { useRef, useState, type KeyboardEvent } from "react";
import { Coins, Gamepad2, ShoppingCart, type LucideIcon } from "lucide-react";
import type { ShopProgress } from "../../../shared/shop-contracts";
import { cn } from "@/lib/utils";
import { areaStatus, useShopCopy } from "./shop-copy";
import { boxStyle, CABINET_ACCENTS, clipStyle, HIT_MIN, JAR, pointStyle, SCENE, SIDEWALK_SPOTS, SPRITES, spriteStyle } from "./scene";
import { SCENE_ART } from "./scene-art";
import { areaStates, BAYS, storeTier, type AreaState, type MapArea } from "./shop-view";
import { outArt } from "./store-view";
import { jarFill, jarStage } from "./token-view";

export type ShopSceneProps = {
  progress: ShopProgress;
  /** The level drawn; below progress.level while a level-up plays, 0 for the closed look. */
  shownLevel: number;
  onOpenArea: (area: MapArea) => void;
  /** The token jar on the Front desk counter; without it there is no jar. */
  onOpenTokens?: () => void;
};

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** Areas without a painted bay keep an icon marker when phones hide the name tags. */
const MARKERS: Partial<Record<MapArea, LucideIcon>> = { street: ShoppingCart, arcade: Gamepad2 };

function Padlock() {
  return <svg viewBox="0 0 13 13" shapeRendering="crispEdges" aria-hidden>
    <path fill="#ffb454" d="M4 1h5v1h1v4h1v6H2V6h1V2h1zm1 2v3h3V3z" /><path fill="#17142e" d="M6 8h1v2H6z" />
  </svg>;
}

/**
 * The painted shop with CSS shutters, tags, sidewalk spots and roof lights. Every area is a
 * button in scene order; the arrow keys move between them with one Tab stop for the scene.
 */
export function ShopScene({ progress, shownLevel, onOpenArea, onOpenTokens }: ShopSceneProps) {
  const copy = useShopCopy();
  const group = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const states = areaStates(progress, shownLevel);
  const state = Object.fromEntries(states.map(row => [row.area, row])) as Record<MapArea, AreaState>;
  const tier = storeTier(progress.opened ? Math.min(shownLevel, progress.level) : 1);
  const tag = (area: MapArea) => area === "street" ? copy.storeTags[tier] : area === "arcade" ? copy.arcadeTag : copy.areas[area];
  const art = outArt(progress, shownLevel, key => SPRITES[key] !== undefined);
  const jar = onOpenTokens && state.front_desk.open ? { label: copy.jar(progress.tokens), sprite: SPRITES[`jar:${jarStage(progress.tokens)}`] } : null;
  const cabinet = art.cabinet.map(itemId => CABINET_ACCENTS[itemId]).filter(Boolean);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(group.current?.querySelectorAll<HTMLButtonElement>(".shop-hit") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key in STEP ? (index + STEP[event.key] + buttons.length) % buttons.length
      : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : undefined;
    if (next === undefined) return;
    event.preventDefault();
    buttons[next].focus();
  };

  return <div ref={group} role="group" aria-label={copy.scene} className="shop-scene" onKeyDown={move}>
    <div className="shop-art" role="img" aria-label={copy.art} style={{ backgroundImage: `url(${SCENE_ART.base})` }} />
    {states.map(({ area, open }) => {
      const sprite = open ? SPRITES[`area:${area}`] : undefined;
      return sprite && <i key={area} className="shop-sprite" style={spriteStyle(sprite)} aria-hidden />;
    })}
    {/* Things that are out: a sprite when one exists, otherwise the furnished bay from painting 18. */}
    {art.bays.map(bay => <i key={`furnished:${bay}`} className="shop-art" style={{ backgroundImage: `url(${SCENE_ART.furnished})`, ...clipStyle(SCENE[bay].clip!) }} aria-hidden />)}
    {art.sprites.map(key => <i key={key} className="shop-sprite" style={spriteStyle(SPRITES[key]!)} aria-hidden />)}
    {jar?.sprite && <i className="shop-sprite" style={spriteStyle(jar.sprite)} aria-hidden />}
    {BAYS.map(area => <div key={area} className="shop-bay" style={boxStyle(SCENE[area].clip ?? SCENE[area].hit)} aria-hidden>
      <div className={cn("shop-shutter", state[area].open && "up")}>
        <Padlock />
        <b>{state[area].opensAt <= 1 ? copy.plateFirst : copy.plateLevel(state[area].opensAt)}</b>
        <span>{state[area].opensAt <= 1 ? copy.plateFirstNote : copy.areas[area]}</span>
      </div>
    </div>)}
    {states.map(({ area, open }) => {
      const point = SCENE[area].tag;
      const Marker = MARKERS[area];
      return point && <span key={area} className={cn("shop-tag", open && "on", Marker && "marked")} style={pointStyle(point)} aria-hidden>
        {Marker && <Marker className="shop-tag-icon" />}<span className="shop-tag-text">{tag(area)}</span>
        {/* Cabinet things that are out and have no sprite yet: one colour each along the tag. */}
        {area === "arcade" && cabinet.length > 0 && <span className="shop-cabinet">{cabinet.map(color => <i key={color} style={{ background: color }} />)}</span>}
      </span>;
    })}
    {SIDEWALK_SPOTS.map((spot, index) => <i key={index} className={cn("shop-spot", state.sidewalk.open && "on")} style={boxStyle(spot)} aria-hidden />)}
    <i className={cn("shop-lights", state.rooftop.open && "on")} aria-hidden />
    {/* Under the buttons, so a click on the jar or its count reaches the jar's button. */}
    {jar && <span className="shop-jar-art" style={boxStyle(JAR.art)} aria-hidden>
      {/* No jar painting yet: a glass jar that fills in four stages. */}
      {!jar.sprite && <span className="shop-jar"><i style={{ height: `${jarFill(progress.tokens)}%` }} /></span>}
      <span className="shop-jar-tag"><Coins />{copy.jarTag(progress.tokens)}</span>
    </span>}
    {states.flatMap((row, index) => {
      const label = `${copy.areas[row.area]} · ${areaStatus(copy, row, tier)}`;
      return [<button key={row.area} type="button" className="shop-hit" style={boxStyle(SCENE[row.area].hit, HIT_MIN)} data-area={row.area}
        aria-label={label} title={label} tabIndex={index === active ? 0 : -1}
        onFocus={() => setActive(index)} onClick={() => onOpenArea(row.area)} />,
      // The jar sits on the counter, so it follows the Front desk for the arrow keys.
      row.area === "front_desk" && jar && <button key="jar" type="button" className="shop-hit" style={boxStyle(JAR.hit, HIT_MIN)}
        aria-label={jar.label} title={jar.label} tabIndex={-1} onClick={onOpenTokens} />];
    })}
  </div>;
}
