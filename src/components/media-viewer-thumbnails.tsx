import { SmallPicture, VideoStill } from "@/components/small-picture";
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from "@/components/ui/carousel";
import { useI18n } from "@/lib/i18n";
import { isVideoMedia, type MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";

const OPTIONS = { containScroll: "keepSnaps", dragFree: true, inViewThreshold: 0.5 } as const;

/** The strip under the viewer for jumping between files. It hides while a note holds the current file in place. */
export function MediaViewerThumbnails({
  media,
  selectedIndex,
  locked,
  workspace,
  full,
  setApi,
  onSelect,
}: {
  media: MediaItem[];
  selectedIndex: number;
  locked: boolean;
  workspace: boolean;
  /** Small squares in one line, so the photo above keeps its room. */
  full: boolean;
  setApi: (api: CarouselApi) => void;
  onSelect: (index: number) => void;
}) {
  const { t } = useI18n();
  if (media.length <= 1) return null;
  return (
    <Carousel
      className={cn("shrink-0", locked && "hidden")}
      setApi={setApi}
      inertOffscreenSlides
      opts={OPTIONS}
    >
      <CarouselContent className="-ml-2">
        {media.map((item, index) => (
          <CarouselItem key={item.key} slideIndex={index} className={cn("pl-2", full ? "basis-auto" : "basis-1/5 sm:basis-1/6")}>
            <button
              type="button"
              onClick={() => onSelect(index)}
              disabled={locked}
              aria-current={index === selectedIndex ? "true" : undefined}
              aria-label={t("mediaNumber", { number: index + 1 })}
              className={cn(
                "relative block overflow-hidden rounded-md border-2 bg-black transition-all",
                full ? "size-12" : "aspect-square w-full",
                workspace && !full && "max-sm:aspect-auto max-sm:h-control",
                index === selectedIndex
                  ? "border-primary opacity-100"
                  : "border-transparent opacity-50 hover:opacity-80",
              )}
            >
              {isVideoMedia(item) ? (
                <>
                  <span className="sr-only">{item.name}</span>
                  <VideoStill url={item.url} className="size-full" />
                </>
              ) : (
                <SmallPicture className="h-full w-full object-cover" url={item.url} loading="lazy" />
              )}
            </button>
          </CarouselItem>
        ))}
      </CarouselContent>
    </Carousel>
  );
}
