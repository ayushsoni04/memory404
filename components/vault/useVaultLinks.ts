"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { playUiSound } from "@/lib/ui-sound";
import useSWR from "swr";
import useSWRInfinite from "swr/infinite";
import { apiUrl } from "@/lib/api-base";
import { clearCardRectsCache } from "@/lib/card-vicinity-stroke";
import { joinInflight } from "@/lib/join-inflight";
import {
  coerceHttpUrl,
  duplicateSaveError,
  linkUrlIssue,
  type LinkApiRow,
} from "@/lib/links";
import { saveFailureMessage } from "@/lib/save-failure";
import { savedPageKey } from "@/lib/save-query";
import { isLaterLinksPage } from "./feed-load";
import { sortLinks } from "./link-utils";
import {
  readJsonStorage,
  readStorageItem,
  writeLinksCacheToStorage,
} from "./storage";
import {
  LINKS_PAGE_SIZE,
  PENDING_POLL_MAX_AGE_MS,
  type LinksPage,
  type SortBy,
} from "./types";

type InitialVaultLinks = {
  openedGroupId: string;
  firstPage: LinksPage;
};

function sameLinkList(left: LinkApiRow[], right: LinkApiRow[]) {
  return (
    left.length === right.length &&
    left.every((link, index) => link === right[index])
  );
}

export function useVaultLinks(
  openedGroupId: string | null,
  sortBy: SortBy,
  initialData: InitialVaultLinks,
) {
  const initialMatches = openedGroupId === initialData.openedGroupId;
  const initialFirstPage = initialData.firstPage;
  const fallbackData = useMemo(
    () => (initialMatches ? [initialFirstPage] : undefined),
    [initialMatches, initialFirstPage],
  );
  const [links, setLinks] = useState<LinkApiRow[]>(() => {
    if (initialMatches) return initialData.firstPage.links;
    const storedGroupId = readStorageItem("memory404-opened-group-id");
    const cache = readJsonStorage<Record<string, LinkApiRow[]>>(
      "memory404-links-cache",
      {},
    );
    if (storedGroupId && cache[storedGroupId]) return cache[storedGroupId];
    return [];
  });
  const [loadingLinks, setLoadingLinks] = useState(() => {
    if (initialMatches) return false;
    const storedGroupId = readStorageItem("memory404-opened-group-id");
    const cache = readJsonStorage<Record<string, LinkApiRow[]>>(
      "memory404-links-cache",
      {},
    );
    return !(storedGroupId && cache[storedGroupId]);
  });
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreLinks, setHasMoreLinks] = useState(
    initialMatches ? initialData.firstPage.hasMore : true,
  );
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollRootRef = useRef<HTMLDivElement | null>(null);
  // The scroll box can be replaced (the feed's particle effect remounts it
  // once the browser's support is known), so the infinite-scroll observer
  // re-attaches whenever it changes.
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const attachScrollRoot = useCallback((node: HTMLDivElement | null) => {
    scrollRootRef.current = node;
    setScrollRoot(node);
  }, []);
  const loadMoreLockRef = useRef(false);
  const [linksCache, setLinksCache] = useState<Record<string, LinkApiRow[]>>(
    () => ({
      ...readJsonStorage<Record<string, LinkApiRow[]>>(
        "memory404-links-cache",
        {},
      ),
      [initialData.openedGroupId]: initialData.firstPage.links,
    }),
  );

  const linksCacheRef = useRef(linksCache);
  useEffect(() => {
    linksCacheRef.current = linksCache;
  }, [linksCache]);

  const linksListUrl = useCallback(
    (groupId: string | null, cursor?: string | null) => {
      const params = new URLSearchParams();
      params.set("limit", String(LINKS_PAGE_SIZE));
      if (groupId && groupId !== "all") {
        params.set("groupId", groupId);
      }
      if (cursor) params.set("cursor", cursor);
      return apiUrl(`/api/links?${params.toString()}`);
    },
    [],
  );

  const getLinksPageKey = useCallback(
    (pageIndex: number, previousPageData: LinksPage | null) => {
      if (!openedGroupId) return null;
      if (previousPageData && !previousPageData.hasMore) return null;
      const cursor =
        pageIndex === 0 ? null : (previousPageData?.nextCursor ?? null);
      if (pageIndex > 0 && !cursor) return null;
      return linksListUrl(openedGroupId, cursor);
    },
    [openedGroupId, linksListUrl],
  );

  const {
    data: swrLinkPages,
    error: swrLinksError,
    mutate: mutateSWRLinks,
    size: linkPageCount,
    setSize: setLinkPageCount,
    isValidating: swrValidating,
    isLoading: swrLinksLoading,
  } = useSWRInfinite<LinksPage>(
    getLinksPageKey,
    async (url: string) => {
      const laterPage = isLaterLinksPage(url);
      if (laterPage) setLoadMoreError(null);
      else setFetchError(null);
      let res: Response;
      try {
        res = await fetch(url);
      } catch (err) {
        const fullMsg =
          err instanceof Error && err.message
            ? err.message
            : "Failed to load links";
        if (laterPage) setLoadMoreError(fullMsg);
        else setFetchError(fullMsg);
        throw err;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof data.error === "string" ? data.error : "Failed to load links";
        const hint =
          typeof data.hint === "string" && data.hint.trim()
            ? ` — ${data.hint.trim()}`
            : "";
        const fullMsg = `${msg}${hint}`;
        if (laterPage) setLoadMoreError(fullMsg);
        else setFetchError(fullMsg);
        throw new Error(fullMsg);
      }
      if (laterPage) setLoadMoreError(null);
      const pageLinks = Array.isArray(data.links)
        ? (data.links as LinkApiRow[])
        : [];
      return {
        links: pageLinks,
        nextCursor:
          typeof data.nextCursor === "string" ? data.nextCursor : null,
        hasMore: Boolean(data.hasMore),
      };
    },
    {
      fallbackData,
      revalidateOnMount: !initialMatches,
      revalidateOnFocus: false,
      revalidateFirstPage: false,
      dedupingInterval: 2000,
      persistSize: false,
    },
  );

  useEffect(() => {
    if (!swrLinkPages) return;
    const flat = swrLinkPages.flatMap((page) => page.links);
    const seen = new Set<string>();
    const deduped: LinkApiRow[] = [];
    for (const link of flat) {
      if (seen.has(link.id)) continue;
      seen.add(link.id);
      deduped.push(link);
    }
    setLinks((current) =>
      sameLinkList(current, deduped) ? current : deduped,
    );
    const lastPage = swrLinkPages[swrLinkPages.length - 1];
    setHasMoreLinks(Boolean(lastPage?.hasMore));
    if (openedGroupId) {
      setLinksCache((prev) => {
        const firstPage = swrLinkPages[0]?.links ?? [];
        if (sameLinkList(prev[openedGroupId] ?? [], firstPage)) return prev;
        const next = { ...prev, [openedGroupId]: firstPage };
        writeLinksCacheToStorage(next);
        return next;
      });
    }
  }, [swrLinkPages, openedGroupId]);

  useEffect(() => {
    if (!swrLinksError || swrValidating) return;
    const msg =
      swrLinksError instanceof Error
        ? swrLinksError.message
        : "Failed to load links";
    const loaded = (swrLinkPages?.length ?? 0) > 0 && linkPageCount > 1;
    if (loaded) {
      setLoadMoreError(msg);
      return;
    }
    setFetchError(msg);
  }, [linkPageCount, swrLinkPages, swrLinksError, swrValidating]);

  useEffect(() => {
    const cached = linksCacheRef.current[openedGroupId || ""];
    const hasPages = Boolean(swrLinkPages?.length);
    if (cached?.length && !hasPages) {
      setLoadingLinks(false);
    } else {
      setLoadingLinks(swrLinksLoading || (swrValidating && !hasPages));
    }
    setLoadingMore(
      swrValidating && linkPageCount > 1 && Boolean(swrLinkPages?.length),
    );
  }, [
    swrValidating,
    swrLinksLoading,
    openedGroupId,
    linkPageCount,
    swrLinkPages,
  ]);

  useEffect(() => {
    setLinkPageCount(1);
    setLoadMoreError(null);
    setHasMoreLinks(
      openedGroupId === initialData.openedGroupId
        ? initialData.firstPage.hasMore
        : true,
    );
    loadMoreLockRef.current = false;
  }, [
    initialData.firstPage.hasMore,
    initialData.openedGroupId,
    openedGroupId,
    setLinkPageCount,
  ]);

  // Age window is intentionally evaluated when `links` changes (same as pre-split).
  // eslint-disable-next-line react-hooks/purity -- cutoff is relative to poll refresh cycles
  const pendingPollCutoff = Date.now() - PENDING_POLL_MAX_AGE_MS;
  const pendingPollIds = useMemo(() => {
    return links
      .filter((l) => {
        if (l.metadataStatus !== "pending") return false;
        if (l.id.startsWith("optimistic-")) return false;
        const created = new Date(l.createdAt).getTime();
        return Number.isFinite(created) && created >= pendingPollCutoff;
      })
      .map((l) => l.id)
      .slice(0, 40);
  }, [links, pendingPollCutoff]);

  const pendingPollKey =
    pendingPollIds.length > 0
      ? apiUrl(`/api/links?ids=${pendingPollIds.join(",")}`)
      : null;

  useSWR(
    pendingPollKey,
    async (url: string) => {
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return [] as LinkApiRow[];
      return Array.isArray(data.links) ? (data.links as LinkApiRow[]) : [];
    },
    {
      refreshInterval: 4000,
      revalidateOnFocus: false,
      dedupingInterval: 3000,
      onSuccess: (fresh) => {
        if (!fresh.length) return;
        const byId = new Map(fresh.map((l) => [l.id, l]));
        void mutateSWRLinks(
          (pages) => {
            if (!pages) return pages;
            return pages.map((page) => ({
              ...page,
              links: page.links.map((l) => byId.get(l.id) ?? l),
            }));
          },
          { revalidate: false },
        );
      },
    },
  );

  const loadLinks = useCallback(() => {
    return mutateSWRLinks();
  }, [mutateSWRLinks]);

  const prependLinkToPages = useCallback(
    (row: LinkApiRow) => {
      void mutateSWRLinks(
        (pages) => {
          if (!pages?.length) {
            return [
              {
                links: [row],
                nextCursor: null,
                hasMore: false,
              },
            ];
          }
          const [first, ...rest] = pages;
          return [
            {
              ...first,
              links: [row, ...first.links.filter((l) => l.id !== row.id)],
            },
            ...rest,
          ];
        },
        { revalidate: false },
      );
    },
    [mutateSWRLinks],
  );

  const removeLinkFromPages = useCallback(
    (id: string) => {
      void mutateSWRLinks(
        (pages) =>
          pages?.map((page) => ({
            ...page,
            links: page.links.filter((l) => l.id !== id),
          })),
        { revalidate: false },
      );
    },
    [mutateSWRLinks],
  );

  const replaceLinkInPages = useCallback(
    (updated: LinkApiRow) => {
      void mutateSWRLinks(
        (pages) =>
          pages?.map((page) => ({
            ...page,
            links: page.links.map((link) =>
              link.id === updated.id ? updated : link,
            ),
          })),
        { revalidate: false },
      );
    },
    [mutateSWRLinks],
  );

  useEffect(() => {
    if (openedGroupId) {
      const cached = linksCacheRef.current[openedGroupId];
      if (cached) {
        setLinks(cached);
      } else {
        setLinks([]);
      }
    }
  }, [openedGroupId]);

  const sortedLinks = useMemo(
    () => sortLinks(links, sortBy),
    [links, sortBy],
  );

  const sortedLinkIdsRef = useRef<string>("");
  useEffect(() => {
    const ids = sortedLinks.map((l) => l.id).join(",");
    if (ids !== sortedLinkIdsRef.current) {
      sortedLinkIdsRef.current = ids;
      clearCardRectsCache();
    }
  }, [sortedLinks]);

  const loadMoreLinks = useCallback(() => {
    if (
      !hasMoreLinks ||
      loadingMore ||
      loadMoreError ||
      swrValidating ||
      loadMoreLockRef.current
    ) {
      return;
    }
    loadMoreLockRef.current = true;
    void setLinkPageCount((n) => n + 1).finally(() => {
      loadMoreLockRef.current = false;
    });
  }, [hasMoreLinks, loadMoreError, loadingMore, setLinkPageCount, swrValidating]);

  const retryLoadMore = useCallback(() => {
    setLoadMoreError(null);
    return mutateSWRLinks();
  }, [mutateSWRLinks]);

  useEffect(() => {
    if (!hasMoreLinks) return;
    const currentSentinel = sentinelRef.current;
    if (!currentSentinel) return;

    // IntersectionObserver reports its baseline state on the very first
    // callback after observe() — if the sentinel is already within
    // rootMargin (e.g. a page of cards doesn't fill the viewport), that
    // fires immediately, mounting a second page's worth of cards in the
    // same burst as the first. Still honor it (skipping it entirely would
    // leave a short page permanently stuck without enough content to
    // reach the real bottom of the screen), just let the current page
    // finish its initial paint first instead of piling both on at once.
    let isBaselineReport = true;
    let baselineTimer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const isIntersecting = entries[0]?.isIntersecting;
        if (isBaselineReport) {
          isBaselineReport = false;
          if (isIntersecting) {
            baselineTimer = setTimeout(loadMoreLinks, 400);
          }
          return;
        }
        if (isIntersecting) {
          loadMoreLinks();
        }
      },
      {
        root: scrollRoot,
        rootMargin: "200px",
      },
    );

    observer.observe(currentSentinel);
    return () => {
      if (baselineTimer !== null) clearTimeout(baselineTimer);
      observer.unobserve(currentSentinel);
    };
  }, [hasMoreLinks, loadMoreLinks, sortedLinks.length, scrollRoot]);

  const inflightSaves = useRef(
    new Map<
      string,
      Promise<{ ok: true; link: LinkApiRow } | { ok: false; error: string }>
    >(),
  );

  const saveLink = useCallback(
    async (
      url: string,
      groupId: string,
      options?: { newGroupName?: string },
    ): Promise<
      { ok: true; link: LinkApiRow } | { ok: false; error: string }
    > => {
      const issue = linkUrlIssue(url);
      if (issue) {
        playUiSound("error");
        return { ok: false, error: issue };
      }
      const normalized = coerceHttpUrl(url);
      if (!normalized) {
        playUiSound("error");
        return { ok: false, error: "Enter a link, like example.com/page" };
      }
      const pageKey = savedPageKey(normalized) ?? normalized;
      return joinInflight(inflightSaves.current, pageKey, async () => {
        const payload: Record<string, string> = { url: normalized };
        if (options?.newGroupName?.trim()) {
          payload.newGroupName = options.newGroupName.trim();
        } else {
          payload.groupId = groupId;
        }

        // Fire during the initiating gesture so AudioContext unlocks before await.
        playUiSound("loading");
        try {
          const res = await fetch(apiUrl("/api/links"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const duplicate = duplicateSaveError(res.status, data);
            if (duplicate) {
              playUiSound("error");
              return { ok: false as const, error: duplicate };
            }
            playUiSound("error");
            const hint =
              typeof data.hint === "string" && data.hint.trim()
                ? ` — ${data.hint.trim()}`
                : "";
            return { ok: false as const, error: `${saveFailureMessage(data)}${hint}` };
          }
          if (data.link && typeof data.link === "object") {
            playUiSound("success");
            return { ok: true as const, link: data.link as LinkApiRow };
          }
          playUiSound("error");
          return { ok: false as const, error: saveFailureMessage(null) };
        } catch {
          playUiSound("error");
          return { ok: false as const, error: saveFailureMessage(null, true) };
        }
      });
    },
    [],
  );

  return {
    links,
    setLinks,
    loadingLinks,
    fetchError,
    loadMoreError,
    retryLoadMore,
    loadingMore,
    loadMoreLinks,
    hasMoreLinks,
    sentinelRef,
    scrollRootRef,
    attachScrollRoot,
    linksCache,
    setLinksCache,
    sortedLinks,
    loadLinks,
    prependLinkToPages,
    removeLinkFromPages,
    replaceLinkInPages,
    saveLink,
  };
}
