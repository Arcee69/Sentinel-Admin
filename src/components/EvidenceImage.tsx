import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImageOff, Loader2, RotateCw } from "lucide-react";
import { operationsApi } from "../services/operations";
import { cn } from "../lib/cn";

/** Signed media links last 15 minutes; refetch a little before that. */
const LINK_STALE_MS = 10 * 60_000;

interface Props {
  media: {
    id: string;
    original_filename: string;
    /** Signed URL the API returns for images that are ready to show. */
    display_url?: string | null;
  };
  className?: string;
}

/**
 * Shows an image attached as evidence. Uses the signed `display_url` from the
 * media record; when that's missing or fails to load (e.g. it expired), a
 * fresh signed link is fetched from the media's download-link endpoint.
 */
export function EvidenceImage({ media, className }: Props) {
  const [useLink, setUseLink] = useState(!media.display_url);
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [failedSrc, setFailedSrc] = useState<string>();
  /** Bumped on retry so the same URL is requested again. */
  const [attempt, setAttempt] = useState(0);

  const link = useQuery({
    queryKey: ["media", media.id, "download-link"],
    queryFn: async () => (await operationsApi.mediaDownloadLink(media.id)).data.url,
    enabled: useLink,
    staleTime: LINK_STALE_MS,
    gcTime: LINK_STALE_MS,
    retry: 1,
  });

  const src = useLink ? link.data : (media.display_url ?? undefined);
  const failed = (!!src && failedSrc === src) || (useLink && link.isError);
  const loading = !failed && (src ? loadedSrc !== src : link.isFetching || link.isPending);
  const alt = media.original_filename || "Report evidence";

  function onError() {
    // The display URL may have expired: fetch a fresh link once before giving up.
    if (!useLink) setUseLink(true);
    else setFailedSrc(src);
  }

  function retry() {
    setFailedSrc(undefined);
    setAttempt((n) => n + 1);
    void link.refetch();
  }

  return (
    <div
      className={cn(
        "relative flex min-h-32 items-center justify-center overflow-hidden rounded-md border border-border bg-secondary/30",
        className,
      )}
    >
      {src && !failed && (
        <a href={src} target="_blank" rel="noreferrer" title="Open full size" className="block w-full">
          <img
            key={`${src}#${attempt}`}
            src={src}
            alt={alt}
            onLoad={() => setLoadedSrc(src)}
            onError={onError}
            className={cn(
              "mx-auto max-h-72 w-full object-contain transition-opacity",
              loading ? "opacity-0" : "opacity-100",
            )}
          />
        </a>
      )}

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading image…
        </div>
      )}

      {failed && (
        <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[11px] text-muted-foreground">
          <ImageOff className="h-5 w-5" />
          Couldn't load this image.
          <button
            type="button"
            onClick={retry}
            disabled={link.isFetching}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
          >
            <RotateCw className={cn("h-3 w-3", link.isFetching && "animate-spin")} />
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
