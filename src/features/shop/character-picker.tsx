import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { useShopCopy } from "./shop-copy";
import { CHARACTER_PRESETS, characterId, parseCharacter, SKIN_TONES, type Character, type CharacterPreset } from "./shop-view";

// Placeholder swatches until the character sprites ship (SPRITES["character:<preset>:<skin>"]).
const SKIN = ["#f3cfa8", "#c98d5c", "#7a4a2b"];
const HAIR: Record<CharacterPreset, { color: string; height: string }> = {
  ponytail: { color: "#3b2416", height: "45%" },
  messy: { color: "#1f1a17", height: "52%" },
  bob: { color: "#5b3a24", height: "62%" },
  curls: { color: "#c0392b", height: "38%" },
};

function Swatch({ preset, skin }: Character) {
  return <span aria-hidden className="relative block size-10 overflow-hidden rounded-full ring-1 ring-border" style={{ background: SKIN[skin] }}>
    <span className="absolute inset-x-0 top-0 rounded-t-full" style={{ background: HAIR[preset].color, height: HAIR[preset].height }} />
  </span>;
}

/** Four presets and three skin tones. Opens on the first visit and from the Character button. */
export function CharacterPicker({ open, onOpenChange, current, onSave, children, returnFocus }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string | null;
  onSave: (characterId: string) => Promise<unknown>;
  /** After the form, such as the owned outfits with their Out switches. */
  children?: ReactNode;
  /** Focus on close when the opener has gone, such as the store's Show me. */
  returnFocus?: () => HTMLElement | null;
}) {
  const copy = useShopCopy();
  const [choice, setChoice] = useState<Character>(() => parseCharacter(current) ?? { preset: "ponytail", skin: 0 });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onSave(characterId(choice));
      onOpenChange(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const option = "flex cursor-pointer items-center justify-center rounded-lg border has-[:checked]:border-primary has-[:checked]:font-semibold has-[:checked]:shadow-[inset_0_0_0_1px_hsl(var(--primary))] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";
  return <Dialog open={open} onOpenChange={onOpenChange} dismissible={!busy} returnFocus={returnFocus} title={copy.pickerTitle}>
    <form className="flex flex-col gap-5" onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset>
        <legend className="text-sm font-medium">{copy.look}</legend>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CHARACTER_PRESETS.map(preset => <label key={preset} className={`${option} min-h-control flex-col gap-2 p-3 text-center text-sm`}>
            <input type="radio" name="shop-preset" className="sr-only" checked={choice.preset === preset} onChange={() => setChoice({ ...choice, preset })} />
            <Swatch preset={preset} skin={choice.skin} />
            {copy.presets[preset]}
          </label>)}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium">{copy.skin}</legend>
        <div className="mt-2 flex gap-2">
          {SKIN_TONES.map(skin => <label key={skin} className={`${option} size-control rounded-full`} title={copy.skins[skin]}>
            <input type="radio" name="shop-skin" className="sr-only" aria-label={copy.skins[skin]} checked={choice.skin === skin} onChange={() => setChoice({ ...choice, skin })} />
            <span aria-hidden className="size-7 rounded-full ring-1 ring-border" style={{ background: SKIN[skin] }} />
          </label>)}
        </div>
      </fieldset>
      {failed && <Notice>{copy.saveFailed}</Notice>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" disabled={busy}>{copy.thisIsMe}</Button>
        <p className="text-sm text-muted-foreground">{copy.pickerNote}</p>
      </div>
    </form>
    {children}
  </Dialog>;
}
