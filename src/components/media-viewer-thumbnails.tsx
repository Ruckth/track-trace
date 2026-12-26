import { SmallPicture } from "@/components/small-picture";
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from "@/components/ui/carousel";
import { useI18n } from "@/lib/i18n";
import { isVideoMedia, type MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PlayCircle } from "lucide-react";

const OPTIONS = { containScroll: "keepSnaps", dragFree: true, inViewThreshold: 0.5 } as const;

/** The strip under the viewer for jumping between files. It hides while a note holds the current file in place. */
export function MediaViewerThumbnails({
  media,
  selectedIndex,
  locked,
  workspace,
  setApi,
  onSelect,
}: {
  media: MediaItem[];
  selectedIndex: number;
  locked: boolean;
  workspace: boolean;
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
          <CarouselItem key={item.key} slideIndex={index} className="basis-1/5 pl-2 sm:basis-1/6">
            <button
              type="button"
              onClick={() => onSelect(index)}
              disabled={locked}
              aria-current={index === selectedIndex ? "true" : undefined}
              aria-label={t("mediaNumber", { number: index + 1 })}
              className={cn(
                "relative block aspect-square w-full overflow-hidden rounded-md border-2 bg-black transition-all",
                workspace && "max-sm:aspect-auto max-sm:h-control",
                index === selectedIndex
                  ? "border-primary opacity-100"
                  : "border-transparent opacity-50 hover:opacity-80",
              )}
            >
              {isVideoMedia(item) ? (
                <>
                  <span className="sr-only">{item.name}</span>
                  <PlayCircle
                    aria-hidden="true"
                    className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-white"
                  />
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
