"use client";

import { memo, useRef, useState } from "react";
import { AppLoader } from "@/components/AppLoader";
import { FaviconImage } from "@/components/vault/FaviconImage";
import MindCardActions from "@/components/vault/MindCardActions";
import { nextCardPreview } from "@/components/vault/preview-fallback";
import {
  googleFaviconUrl,
  linkHostname,
  placeholderImageFor,
  requiresLoginPlaceholder,
  type LinkApiRow,
} from "@/lib/links";
import { brandThumbnailInvertInDark } from "@/lib/link-providers";
import {
  getFeedImageSrcSet,
  getFeedImageUrl,
  getProxiedImageUrl,
} from "@/lib/screenshot";

type Props = {
  link: LinkApiRow;
  onOpen: (link: LinkApiRow, originEl: HTMLElement) => void;
  priority?: boolean;
  imageSizes?: string;
  entering?: boolean;
  /** When provided the card becomes draggable and fires this callback on dragStart. */
  onDragToTrash?: (linkId: string) => void;
};

/** Hosts that answer CORS requests (Access-Control-Allow-Origin: *). */
const CORS_IMAGE_HOSTS = new Set(["res.cloudinary.com", "cloudinary-res.cloudinary.com"]);

/**
 * The feed's particle effect paints cards through html-in-canvas, which only
 * draws images that are same-origin or loaded with CORS. Relative URLs are
 * ours; Cloudinary is loaded with CORS (when `cors` is allowed); any other
 * absolute URL goes through our image proxy. Pure, so server and client agree.
 */
function canvasSafeImage(
  src: string | undefined,
  { cors = true }: { cors?: boolean } = {},
): { src: string | undefined; cors: boolean } {
  if (!src || !/^https?:\/\//i.test(src)) return { src, cors: false };
  try {
    if (cors && CORS_IMAGE_HOSTS.has(new URL(src).hostname)) return { src, cors: true };
  } catch {
    return { src, cors: false };
  }
  return { src: `/api/image-proxy?url=${encodeURIComponent(src)}`, cors: false };
}

function isJunkFavicon(url: string | null | undefined): boolean {
  if (!url) return true;
  return /dummyimage\.com|placehold\.|via\.placeholder/i.test(url);
}

function LinkCard({
  link,
  onOpen,
  priority = false,
  imageSizes = "50vw",
  entering = false,
}: Props) {
  const cardRef = useRef<HTMLElement | null>(null);
  const previewRef = useRef<HTMLSpanElement | null>(null);
  const host = linkHostname(link.url);
  const pending = link.metadataStatus === "pending" || !!link.isPending;
  const loginGated = requiresLoginPlaceholder(link.url);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Prefer placeholder for auth/LMS hosts even if a stale cache still has a
  // Cloudinary screenshot of a "please wait" interstitial.
  const resolvedImageUrl = loginGated
    ? placeholderImageFor(link.url)
    : (fallbackUrl ?? link.imageUrl);
  const feedImage = canvasSafeImage(getFeedImageUrl(resolvedImageUrl));
  const feedSrc = feedImage.src;
  // A srcset is only built for Cloudinary, which is CORS-safe.
  const feedSrcSet = loginGated ? undefined : getFeedImageSrcSet(resolvedImageUrl);
  // The pill's icon has no crossOrigin attribute, so it always comes via the proxy.
  const faviconSrc = canvasSafeImage(
    !isJunkFavicon(link.faviconUrl)
      ? getProxiedImageUrl(link.faviconUrl)
      : getProxiedImageUrl(googleFaviconUrl(link.url, 64) ?? undefined),
    { cors: false },
  ).src;
  const invert =
    !loginGated && brandThumbnailInvertInDark(link.url) ? "invert" : "";

  const showLoader = pending;
  const showMark = !loginGated && (broken || !feedSrc);
  const markLetter = (host[0] ?? "•").toUpperCase();

  const openDetails = () => {
    const origin = previewRef.current ?? cardRef.current;
    if (origin) onOpen(link, origin);
  };

  return (
    <article
      ref={cardRef}
      className={`mind-card min-w-0 max-w-full break-inside-avoid [overflow-wrap:anywhere]${entering ? " mind-card-enter" : ""}`}
      draggable
      onDragStart={(e) => {
        // Avoid treating a normal click as a drag (which suppresses click).
        e.dataTransfer.setData("linkId", link.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        // Ignore clicks from in-preview action controls.
        if ((e.target as HTMLElement).closest("[data-card-action]")) return;
        const origin = previewRef.current ?? cardRef.current;
        if (origin) onOpen(link, origin);
      }}
    >
      <div className="mind-card-shell group relative rounded-[4px] bg-surface-elevated transition-transform duration-[var(--duration-press)] ease-[var(--ease-out)] active:scale-[0.985]">
        <span className="mind-card-stroke" aria-hidden />
        <div
          role="button"
          tabIndex={0}
          id={`feed-card-${link.id}`}
          data-feed-card=""
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home End"
          aria-label={`Open details for ${link.displayTitle}`}
          className="relative z-[1] block w-full cursor-pointer overflow-hidden rounded-[var(--mind-card-radius)] text-left outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_40%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          onClick={(e) => {
            e.stopPropagation();
            openDetails();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            openDetails();
          }}
        >
          <span
            ref={previewRef}
            className="mind-card-preview relative block w-full overflow-hidden bg-surface"
          >
            {showMark ? (
              <span
                data-preview="missing"
                className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-surface px-4 text-center"
              >
                <span
                  aria-hidden
                  className="flex size-10 items-center justify-center rounded-full border border-border bg-surface-elevated text-[15px] font-medium text-muted"
                >
                  {markLetter}
                </span>
                <span className="line-clamp-2 max-w-full text-[11px] leading-snug text-subtle">
                  {host}
                </span>
              </span>
            ) : (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- Cloudinary srcset + native lazy; no activation queue */}
                <img
                  key={`${link.id}-${resolvedImageUrl}`}
                  src={feedSrc}
                  srcSet={feedSrcSet}
                  crossOrigin={feedImage.cors ? "anonymous" : undefined}
                  sizes={feedSrcSet ? imageSizes : undefined}
                  alt={link.displayTitle}
                  loading={priority ? "eager" : "lazy"}
                  fetchPriority={priority ? "high" : "auto"}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  draggable={false}
                  onLoad={() => setLoaded(true)}
                  className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-200 ${
                    loaded ? "opacity-100" : "opacity-0"
                  } ${invert} ${showLoader ? "opacity-60" : ""}`}
                  onError={() => {
                    if (loginGated) return;
                    const next = nextCardPreview(
                      resolvedImageUrl,
                      googleFaviconUrl(link.url),
                      fallbackUrl !== null,
                    );
                    if (next) {
                      setFallbackUrl(next);
                      setLoaded(false);
                      return;
                    }
                    setBroken(true);
                  }}
                />
              </>
            )}
            <span className="mind-card-hover-scrim pointer-events-none absolute inset-0 bg-black/0 opacity-0" />
            {/* Name pill: site icon + the link's name on a dark glass chip. */}
            <span
              className="card-source pointer-events-none absolute bottom-3 left-3 z-[1]"
            >
              {faviconSrc && !showMark ? (
                <FaviconImage
                  key={faviconSrc}
                  src={faviconSrc}
                  size={22}
                  loading={priority ? "eager" : "lazy"}
                  className="size-[22px] shrink-0 rounded-full object-cover"
                />
              ) : null}
              <span
                className="card-source-name truncate [overflow-wrap:anywhere]"
                title={link.displayTitle}
              >
                {link.displayTitle}
              </span>
            </span>
            {showLoader ? (
              <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                <AppLoader compact progressive label="capturing" />
              </span>
            ) : null}
          </span>
        </div>
        <MindCardActions url={link.url} host={host} />
      </div>
      {link.notes || showLoader ? (
        <div className="mind-card-caption">
          {link.notes ? (
            <p
              className="line-clamp-2 min-w-0 text-[12px] leading-snug [overflow-wrap:anywhere]"
              title={link.notes}
            >
              {link.notes}
            </p>
          ) : null}
          {showLoader ? (
            <p className="mt-0.5 text-[11px]">Capturing screenshot…</p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/**
 * Memoized so it only re-renders when the `link` prop reference changes.
 * This prevents 24+ re-renders on every VaultInbox state update (copiedId,
 * openedLinkId, gridSize, etc.) that have nothing to do with individual cards.
 */
export default memo(LinkCard);
