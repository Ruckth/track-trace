import { Camera, Images, Maximize2, MessageCircle, RotateCcw, SwitchCamera, X, Zap, ZapOff } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { PendingPicture } from "@/components/pending-picture";
import { usePhoneCamera } from "@/components/phone-camera";
import { Button, IconButton } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { insideApp, isAndroidChrome, type CameraProblem } from "@/lib/camera";
import { useCameraCopy } from "@/lib/camera-copy";
import { CameraSession } from "@/lib/camera-session";
import { useI18n } from "@/lib/i18n";
import type { PendingMedia } from "@/lib/types";
import { COMPUTER, useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";
import { outsideLine } from "../../shared/ticket-pages";

export type CameraViewHandle = { /** Closes at once without photos, and asks about them else. */ requestClose: () => void };

/** What the screen shows, upright and without hidden data. One canvas for all photos, because a phone frees them late. */
async function takePicture(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context || !canvas.width || !canvas.height) return null;
  context.drawImage(video, 0, 0);
  const picture = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", 0.92));
  return picture && new File([picture], `camera-${Date.now()}.jpg`, { type: "image/jpeg" });
}

/** The live picture. Each stream gets a new element: Safari draws a second one on the same element too small. */
function LivePicture({ stream, label, mirrored, video, onPlaying }: { stream: MediaStream; label: string; mirrored: boolean; video: Ref<HTMLVideoElement>; onPlaying: () => void }) {
  const element = useRef<HTMLVideoElement>(null);
  useImperativeHandle(video, () => element.current!, []);
  useEffect(() => {
    const player = element.current!;
    player.srcObject = stream;
    player.play().catch(() => undefined);
    return () => { player.srcObject = null; };
  }, [stream]);
  // Mirrored on the screen, as people know themselves. Never in the photo.
  return <video ref={element} autoPlay muted playsInline aria-label={label} onCanPlay={onPlaying} onPlaying={onPlaying}
    className={cn("absolute inset-0 size-full object-contain", mirrored && "-scale-x-100")} />;
}

/**
 * Takes photos one after another. Every photo is in the draft at once, so leaving loses none; `photos` are those added
 * since it opened. The same element serves the full and the small view, because moving a video starts it again.
 */
export function CameraView({ ref, photos, free, request, small = false, resting = false, place, onFiles, onRemove, onUse, onClose, onSmall, onResume }: {
  ref?: Ref<CameraViewHandle>;
  photos: PendingMedia[];
  /** How many more photos fit. */
  free: number;
  /** What the team asked for. */
  request?: string;
  small?: boolean;
  /** Somebody writes, or something lies over it. */
  resting?: boolean;
  /** Where the photos go, for the phone's own camera. */
  place: string;
  onFiles: (files: File[]) => void; onRemove: (photo: PendingMedia) => void;
  /** Goes back to the draft, with the photos. */
  onUse: () => void;
  /** Goes back without photos. */
  onClose: () => void;
  onSmall?: (small: boolean) => void;
  /** Open was tapped while it rests. */
  onResume?: () => void;
}) {
  const { t } = useI18n();
  const copy = useCameraCopy();
  const computer = useMediaQuery(COMPUTER);
  const [session] = useState(() => new CameraSession());
  const { stage, stream, run, side, light, canTurn } = useSyncExternalStore(session.subscribe, session.getState);
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const keep = useRef<HTMLButtonElement>(null), close = useRef<HTMLButtonElement>(null), files = useRef<HTMLInputElement>(null);
  const taking = useRef(false), mounted = useRef(false), thrown = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const [said, setSaid] = useState("");
  const problem = stage === "starting" || stage === "live" || stage === "paused" ? null : stage;
  const taken = photos.length, live = stage === "live" && free > 0;

  useEffect(() => {
    let on = true;
    mounted.current = true;
    // Development mounts twice in one go. The camera is asked for once.
    queueMicrotask(() => { if (on) void session.start(); });
    return () => {
      on = mounted.current = false;
      session.close();
      if (canvas.current) canvas.current.width = canvas.current.height = 0;
    };
  }, [session]);
  const rested = useRef(false);
  useEffect(() => {
    if (resting === rested.current) return;
    rested.current = resting;
    if (resting) session.pause();
    else session.wake(false);
  }, [resting, session]);

  function add(list: File[]) {
    if (!list.length) return;
    onFiles(list);
    // Without a picture of our own there is nothing more to do here.
    if (problem) onUse();
  }
  const phone = usePhoneCamera(place, add);
  const shoot = () => {
    if (!live || taking.current || !video.current) return;
    taking.current = true;
    if (!canvas.current) canvas.current = document.createElement("canvas");
    void takePicture(video.current, canvas.current).catch(() => null).then(photo => {
      taking.current = false;
      // Somebody may be quicker than the picture: it is kept all the same.
      if (photo && !thrown.current) onFiles([photo]);
      if (!mounted.current) return;
      setSaid(photo ? copy.taken(taken + 1) : copy.notTaken);
      if (!photo) return;
      navigator.vibrate?.(12);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) video.current?.animate([{ opacity: 0.1 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
    });
  };
  function requestClose() {
    if (!taken) { onClose(); return; }
    setLeaving(true);
    requestAnimationFrame(() => keep.current?.focus());
  }
  useImperativeHandle(ref, () => ({ requestClose }));
  function throwAway() {
    thrown.current = true;
    for (const photo of photos) onRemove(photo);
    onClose();
  }

  const shutter = <button type="button" data-slot="shutter" aria-label={t("takePhoto")} aria-disabled={!live || undefined} onClick={shoot}
    className={cn("touch-area relative shrink-0 rounded-full bg-primary outline outline-2 outline-offset-[3px] outline-primary transition-transform active:scale-95 focus-visible:ring-4 focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:active:scale-100 forced-colors:border",
      small ? "m-2 size-10" : "m-1.5 size-[3.75rem]")} />;
  const use = taken > 0 && <Button type="button" onClick={onUse}>{copy.use(taken)}</Button>;
  const closeButton = <IconButton ref={close} data-camera-close label={t("closeDialog")} onClick={requestClose}><X aria-hidden /></IconButton>;
  const question = <div className="flex min-h-14 items-center gap-2 ps-2" role="group" aria-label={copy.keep(taken)} onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setLeaving(false);
    requestAnimationFrame(() => close.current?.focus());
  }}>
    <p className="min-w-0 flex-1 text-sm font-semibold">{copy.keep(taken)}</p>
    <Button type="button" variant="outline" onClick={throwAway}>{copy.remove}</Button>
    <Button ref={keep} type="button" onClick={onUse}>{copy.keepThem}</Button>
  </div>;

  return <>
    {!small && <div className="flex min-h-14 shrink-0 items-center gap-1 border-b px-2 pt-[env(safe-area-inset-top)]">
      {closeButton}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold leading-5">{t("camera")}</h2>
        {taken > 0 && <p className="text-xs leading-4 text-muted-foreground">{copy.of(taken, taken + free)}</p>}
      </div>
      {light !== null && <IconButton label={copy.light} aria-pressed={light} onClick={() => void session.setLight(!light)}>{light ? <Zap aria-hidden className="text-primary" /> : <ZapOff aria-hidden />}</IconButton>}
      {canTurn && !problem && <IconButton label={copy.turn} onClick={() => void session.turn()}><SwitchCamera aria-hidden /></IconButton>}
      {onSmall && <Button type="button" variant="outline" className="max-[359px]:w-button max-[359px]:px-0" onClick={() => onSmall(true)}>
        <MessageCircle aria-hidden className="text-primary" /><span className="max-[359px]:sr-only">{copy.readChat}</span>
      </Button>}
    </div>}
    {!small && request && <p className="flex shrink-0 gap-2 px-3.5 py-2 text-sm leading-5">
      <MessageCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" /><span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{request}</span>
    </p>}
    <div data-slot="camera-picture" hidden={small && resting} className={cn("relative mx-2 grid min-h-0 flex-1 place-items-center overflow-hidden rounded-xl", stream ? "bg-black" : "border", (small || !request) && "mt-2", small && resting && "hidden")}>
      {stream && <LivePicture key={run} stream={stream} label={t("camera")} mirrored={side === "user"} video={video} onPlaying={session.playing} />}
      {stage === "starting" && <div role="status" className={cn("relative flex flex-col items-center gap-1 p-4 text-center text-sm", stream && "text-white")}>
        <Spinner aria-hidden className="mb-1 size-5" /><p className="font-medium">{copy.starting}</p>{!small && !stream && <p>{copy.allow}</p>}
      </div>}
      {stage === "paused" && !(small && resting) && <Paused photos={taken} over={stream !== null} onOpen={() => session.wake(true)} />}
      {problem && <Help problem={problem} computer={computer} short={small} onAgain={() => void session.start()} onPhone={phone.open} onChoose={() => files.current?.click()} />}
    </div>
    {phone.input}
    <input ref={files} data-slot="camera-files" type="file" accept="image/*" multiple hidden onChange={event => { add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    <p role="status" className="sr-only">{said}</p>
    {leaving && taken > 0 ? <div className="shrink-0 px-2 pb-[max(.75rem,env(safe-area-inset-bottom))] pt-1.5">{!small && <Strip photos={photos} onRemove={onRemove} />}{question}</div>
      : small && resting ? <div className="flex min-h-[3.25rem] shrink-0 items-center gap-2 px-3">
        <Camera aria-hidden className="size-4 shrink-0" />
        <p className="min-w-0 flex-1 text-sm font-semibold">{copy.paused}{taken > 0 && ` · ${copy.photos(taken)}`}</p>
        <Button type="button" variant="outline" onClick={() => { onResume?.(); session.wake(true); }}>{copy.open}</Button>
      </div>
      : small ? <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-1 px-1.5 pb-1">
        <div className="flex">{closeButton}<IconButton label={copy.bigger} onClick={() => onSmall?.(false)}><Maximize2 aria-hidden /></IconButton></div>
        {shutter}
        <div className="flex justify-end">{use}</div>
      </div>
      : <div className={cn("shrink-0 px-2 pb-[max(.75rem,env(safe-area-inset-bottom))] pt-1.5", problem && !taken && "pt-0")}>
        <Strip photos={photos} onRemove={onRemove} />
        {free <= 0 && <p className="pb-1 text-center text-xs text-muted-foreground">{copy.full}</p>}
        {(!problem || taken > 0) && <div className="grid min-h-[4.75rem] grid-cols-[1fr_auto_1fr] items-center gap-1">
          <div className="flex"><IconButton label={copy.choose} disabled={free <= 0} onClick={() => files.current?.click()}><Images aria-hidden /></IconButton></div>
          {problem ? <span /> : shutter}
          <div className="flex justify-end">{use}</div>
        </div>}
      </div>}
  </>;
}

/** The photos taken so far. The newest is at the end, and in view. */
function Strip({ photos, onRemove }: { photos: PendingMedia[]; onRemove: (photo: PendingMedia) => void }) {
  const copy = useCameraCopy();
  const list = useRef<HTMLUListElement>(null);
  const count = photos.length;
  useEffect(() => { list.current?.scrollTo({ left: list.current.scrollWidth }); }, [count]);
  if (!count) return null;
  return <ul ref={list} data-slot="camera-strip" className="flex gap-3 overflow-x-auto px-1 pb-1 pt-2.5">
    {photos.map((photo, index) => <li key={photo.id} aria-label={copy.photo(index + 1)} className="relative shrink-0">
      <PendingPicture item={photo} className="size-[4.5rem]" />
      <Button type="button" variant="outline" size="icon-sm" aria-label={copy.removePhoto(index + 1)} className="absolute -end-2 -top-2 bg-background" onClick={() => onRemove(photo)}><X aria-hidden /></Button>
    </li>)}
  </ul>;
}

function Paused({ photos, over, onOpen }: { photos: number; over: boolean; onOpen: () => void }) {
  const copy = useCameraCopy();
  return <div role="status" className={cn("relative flex flex-col items-center gap-2 p-4 text-center text-sm font-medium", over && "rounded-xl bg-background")}>
    <p>{copy.paused}{photos > 0 && ` · ${copy.photos(photos)}`}</p>
    <Button type="button" onClick={onOpen}>{copy.open}</Button>
  </div>;
}

/** Why there is no picture, and the ways to a photo all the same. The phone's own camera works also when ours is blocked. */
function Help({ problem, computer, short, onAgain, onPhone, onChoose }: { problem: CameraProblem; computer: boolean; short: boolean; onAgain: () => void; onPhone: () => void; onChoose: () => void }) {
  const copy = useCameraCopy();
  const app = insideApp(navigator.userAgent), away = problem === "blocked" && app !== null;
  /** The question was only closed, so it can come again. */
  const [canAsk, setCanAsk] = useState(false);
  useEffect(() => {
    if (problem !== "blocked") return;
    let open = true;
    void Promise.resolve().then(() => navigator.permissions.query({ name: "camera" })).then(({ state }) => { if (open) setCanAsk(state === "prompt"); }, () => undefined);
    return () => { open = false; };
  }, [problem]);
  const title = away ? copy.insideApp : copy[problem];
  const steps = away ? [] : problem === "blocked" ? canAsk ? [copy.notAllowedYet] : [isAndroidChrome(navigator.userAgent) ? copy.menuStep : copy.iconStep, copy.turnOn] : problem === "busy" ? [copy.closeOther] : [];
  const button = (label: ReactNode, onClick: () => void, first: boolean) => <Button type="button" variant={first ? "default" : "outline"} onClick={onClick}>{label}</Button>;
  const again = button(<><RotateCcw aria-hidden />{copy.tryAgain}</>, onAgain, !away);
  return <div role="alert" className="max-h-full max-w-sm overflow-y-auto p-4 text-center text-sm">
    <h3 className="text-base font-semibold">{title}</h3>
    {!short && steps.length > 0 && (steps.length === 1 ? <p className="pt-1">{steps[0]}</p> : <ol className="divide-y pt-1 text-start">
      {steps.map((step, index) => <li key={step} className="flex gap-2.5 py-2"><b aria-hidden className="text-primary">{index + 1}</b><span>{step}</span></li>)}
    </ol>)}
    <div className="flex flex-wrap justify-center gap-2 pt-3">
      {!away && again}
      {!computer && button(<><Camera aria-hidden />{copy.phone}</>, onPhone, away)}
      {!short && button(<><Images aria-hidden />{copy.choose}</>, onChoose, false)}
      {away && app === "line" && <Button asChild variant="outline"><a href={outsideLine(window.location.href)}>{copy.openOutside}</a></Button>}
      {away && !short && again}
    </div>
  </div>;
}
