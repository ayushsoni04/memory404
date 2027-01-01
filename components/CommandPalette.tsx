"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandLoading,
} from "cmdk";
import { ArrowDown, ArrowUp, CornerDownLeft, Folder, LayoutGrid, Plus, Search, Settings, Trash2 } from "lucide-react";
import { PaletteHighlight } from "@/components/vault/PaletteHighlight";
import "@/components/vault/palette.css";
import { apiUrl } from "@/lib/api-base";
import { asSentence, explainLoadError } from "@/lib/load-error";
import type { LinkApiRow } from "@/lib/links";
import LoadRecovery from "@/components/LoadRecovery";
import MorphText from "@/components/MorphText";
import SearchResultText from "@/components/vault/SearchResultText";
import { openShortcutHelp } from "@/components/vault/ShortcutHelp";
import {
  matchingPalettePages,
  paletteMissCopy,
  palettePagesForUser,
} from "@/lib/palette-pages";
import { NOTE_DONE_LABEL, noteCountLabel, noteIssue, SAVE_NOTE_LABEL } from "@/lib/note-limit";
import { saveLinkNote } from "@/lib/save-link-note";
import { NoteCount } from "@/components/vault/NoteCount";
import { groupsMatchingQuery } from "@/lib/group-query";
import { saveOfferUrl } from "@/lib/save-query";
import {
  anotherDialogIsOpen,
  isPaletteShortcut,
  shouldTogglePalette,
} from "@/lib/palette-shortcut";
import {
  commandPaletteJumpGroups,
  searchResultGroupLabel,
} from "@/lib/search-group";

type PaletteGroup = { id: string; name: string };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: PaletteGroup[];
  onSelectGroup: (id: string) => void;
  onOpenLink?: (link: LinkApiRow, originEl: HTMLElement) => void;
  onSaveUrl?: (
    url: string,
  ) => Promise<
    { ok: true; link: LinkApiRow } | { ok: false; error: string }
  >;
  onNoteSaved?: (link: LinkApiRow) => void;
  isOwner?: boolean;
};

export default function CommandPalette({
  open,
  onOpenChange,
  groups,
  onSelectGroup,
  onOpenLink,
  onSaveUrl,
  onNoteSaved,
  isOwner = false,
}: Props) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [linkResults, setLinkResults] = useState<LinkApiRow[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingUrl, setSavingUrl] = useState(false);
  const [savedLink, setSavedLink] = useState<LinkApiRow | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchRecoveryRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);
  const savingUrlRef = useRef(false);
  const savingNoteRef = useRef(false);
  const searchWasLoading = useRef(false);
  const retryArmed = useRef(false);
  const retryQueryRef = useRef("");

  const closePalette = useCallback(() => {
    onOpenChange(false);
    setSearch("");
    requestIdRef.current++;
    setLinkResults([]);
    setLoadingLinks(false);
    setSearchError(null);
    setSearchAttempt(0);
    setSaveError(null);
    setSavingUrl(false);
    setSavedLink(null);
    setNote("");
    setNoteError(null);
    setSavingNote(false);
  }, [onOpenChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e)) return;
      e.preventDefault();
      if (!shouldTogglePalette(open, anotherDialogIsOpen())) return;
      if (open) closePalette();
      else onOpenChange(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange, closePalette]);

  // Return focus to whatever opened the palette (the Search button, or the
  // control in use before ⌘K) once it closes, unless the close itself moved
  // focus somewhere on purpose, such as an opened link's details.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      return;
    }
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (!target) return;
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      if ((active === null || active === document.body) && target.isConnected) {
        target.focus({ preventScroll: true });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || !savedLink) return;
    const timer = window.setTimeout(() => noteRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open, savedLink]);

  useEffect(() => {
    const wasLoading = searchWasLoading.current;
    searchWasLoading.current = loadingLinks;
    if (!retryArmed.current) return;
    if (retryQueryRef.current !== search.trim()) {
      retryArmed.current = false;
      return;
    }
    if (!wasLoading || loadingLinks) return;
    retryArmed.current = false;
    if (searchError) {
      const recovery = searchRecoveryRef.current?.querySelector("button, a");
      if (recovery instanceof HTMLElement) recovery.focus();
      return;
    }
    searchRef.current?.focus();
  }, [loadingLinks, search, searchError]);

  const handleDialogOpenChange = useCallback(
    (next: boolean) => {
      if (next) onOpenChange(true);
      else closePalette();
    },
    [onOpenChange, closePalette],
  );

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    const query = value.trim();
    if (!query) {
      requestIdRef.current++;
      setLinkResults([]);
      setLoadingLinks(false);
      setSearchError(null);
    } else {
      setLinkResults([]);
      setLoadingLinks(true);
      setSearchError(null);
      setSaveError(null);
    }
  }, []);

  const clearSearch = useCallback(() => {
    handleSearchChange("");
    searchRef.current?.focus();
  }, [handleSearchChange]);

  useEffect(() => {
    const query = search.trim();
    if (!query) return;
    const requestId = ++requestIdRef.current;
    const timer = setTimeout(() => {
      void fetch(apiUrl(`/api/links?search=${encodeURIComponent(query)}&limit=8`))
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(
              typeof data.error === "string" ? data.error : "Search failed",
            );
          }
          return data;
        })
        .then((data) => {
          if (requestId !== requestIdRef.current) return;
          setLinkResults(Array.isArray(data.links) ? data.links : []);
          setSearchError(null);
        })
        .catch((error: unknown) => {
          if (requestId !== requestIdRef.current) return;
          setLinkResults([]);
          setSearchError(
            error instanceof Error ? error.message : "Search failed",
          );
        })
        .finally(() => {
          if (requestId === requestIdRef.current) setLoadingLinks(false);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [search, searchAttempt]);

  const jumpGroups = useMemo(() => commandPaletteJumpGroups(groups), [groups]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return jumpGroups.slice(0, 6);
    return groupsMatchingQuery(jumpGroups, q);
  }, [jumpGroups, search]);

  const pages = useMemo(
    () => matchingPalettePages(search, palettePagesForUser(isOwner)),
    [isOwner, search],
  );

  const openLink = useCallback((url: string) => {
    window.open(url, "_blank", "noopener,noreferrer");
  }, []);

  const offerUrl = saveOfferUrl(
    search,
    linkResults.map((link) => link.url),
  );

  const saveOfferedUrl = useCallback(async () => {
    if (!offerUrl || !onSaveUrl || savingUrlRef.current) return;
    savingUrlRef.current = true;
    setSavingUrl(true);
    setSaveError(null);
    try {
      const result = await onSaveUrl(offerUrl);
      if (!result.ok) {
        setSaveError(result.error);
        return;
      }
      setSavedLink(result.link);
      setNote("");
      setNoteError(null);
    } finally {
      savingUrlRef.current = false;
      setSavingUrl(false);
    }
  }, [offerUrl, onSaveUrl]);

  const finishNote = useCallback(async () => {
    if (!savedLink || savingNoteRef.current) return;
    const trimmed = note.trim();
    if (!trimmed) {
      closePalette();
      return;
    }
    const issue = noteIssue(note);
    if (issue) {
      setNoteError(issue);
      noteRef.current?.focus();
      return;
    }
    savingNoteRef.current = true;
    setSavingNote(true);
    setNoteError(null);
    try {
      const result = await saveLinkNote(savedLink.id, trimmed);
      if (!result.ok) {
        setNoteError(result.error);
        noteRef.current?.focus();
        return;
      }
      onNoteSaved?.(result.link);
      closePalette();
    } finally {
      savingNoteRef.current = false;
      setSavingNote(false);
    }
  }, [closePalette, note, onNoteSaved, savedLink]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleDialogOpenChange}
      label="Command palette"
      shouldFilter={false}
      contentClassName="palette-dialog"
      overlayClassName="palette-overlay"
    >
      {savedLink ? (
        <form
          className="flex flex-col gap-2 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void finishNote();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") event.stopPropagation();
          }}
        >
          <p className="text-[12px] font-medium text-success" role="status">
            Link saved
          </p>
          <label htmlFor="palette-save-note" className="text-[11px] text-muted">
            Add a note
          </label>
          <textarea
            ref={noteRef}
            id="palette-save-note"
            value={note}
            rows={2}
            placeholder="What should you remember?"
            aria-invalid={noteError ? true : undefined}
            aria-describedby={
              [noteCountLabel(note) ? "palette-note-count" : null, noteError ? "palette-note-error" : null]
                .filter(Boolean)
                .join(" ") || undefined
            }
            onChange={(event) => {
              setNote(event.target.value);
              setNoteError(noteIssue(event.target.value));
            }}
            className="w-full resize-none rounded-md border border-border bg-transparent px-2.5 py-1.5 text-[13px] text-foreground outline-none placeholder:text-subtle focus-visible:bg-surface"
          />
          <NoteCount notes={note} id="palette-note-count" />
          {noteError ? (
            <p id="palette-note-error" className="text-[12px] text-danger" role="alert">
              {noteError}
            </p>
          ) : null}
          <div>
            <button
              type="submit"
              disabled={savingNote || Boolean(noteIssue(note))}
              aria-busy={savingNote || undefined}
              className="inline-flex min-h-11 items-center rounded-full bg-pill-active px-3 text-[13px] font-medium text-pill-active-fg transition-[transform,opacity] duration-[var(--duration-press)] ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_70%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated disabled:opacity-50 sm:min-h-8"
            >
              <MorphText duration={220}>
                {savingNote ? "Saving…" : note.trim() ? SAVE_NOTE_LABEL : NOTE_DONE_LABEL}
              </MorphText>
            </button>
          </div>
        </form>
      ) : null}
      {savedLink ? null : (
      <div className="palette-field">
        <Search className="size-[18px] shrink-0" strokeWidth={1.8} aria-hidden />
        <CommandInput
          ref={searchRef}
          value={search}
          onValueChange={handleSearchChange}
          placeholder="Search links, groups and pages…"
          className="palette-input"
        />
        <kbd className="palette-kbd">Esc</kbd>
      </div>
      )}
      {savedLink ? null : (
      <CommandList ref={listRef} className="palette-list">
        <PaletteHighlight listRef={listRef} />
        {loadingLinks ? (
          <CommandLoading className="px-2 py-1.5 text-[12px] text-subtle">
            Searching links…
          </CommandLoading>
        ) : null}

        {searchError && !loadingLinks ? (
          <div
            ref={searchRecoveryRef}
            className="flex flex-col items-start gap-2 px-2 py-3"
            role="alert"
          >
            <p className="text-[13px] text-danger">
              {asSentence(explainLoadError(searchError) ?? searchError)} Your library is
              unchanged.
            </p>
            <LoadRecovery
              message={explainLoadError(searchError) ?? searchError}
              returnPath="/"
              onRetry={() => {
                retryArmed.current = true;
                retryQueryRef.current = search.trim();
                searchRef.current?.focus();
                setLoadingLinks(true);
                setSearchError(null);
                setSearchAttempt((attempt) => attempt + 1);
              }}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-pill-active px-3 text-[13px] font-medium text-pill-active-fg outline-none transition-[transform,opacity] duration-[var(--duration-press)] ease-[var(--ease-out)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_70%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated active:scale-[0.97] sm:min-h-8"
            />
          </div>
        ) : null}

        {search.trim() &&
        !loadingLinks &&
        !searchError &&
        !filteredGroups.length &&
        !linkResults.length &&
        !pages.length &&
        !offerUrl ? (
          <div className="flex flex-col items-start gap-2 px-2 py-3">
            <p className="text-[13px] text-subtle" role="status">
              {paletteMissCopy(search)}
            </p>
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={clearSearch}
              className="inline-flex min-h-11 items-center rounded-full bg-pill px-3 text-[13px] font-medium text-foreground outline-none transition-[transform,opacity] duration-[var(--duration-press)] ease-[var(--ease-out)] hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_70%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated active:scale-[0.97] sm:min-h-8"
            >
              Clear search
            </button>
          </div>
        ) : null}

        {offerUrl && !loadingLinks && !searchError && onSaveUrl ? (
          <CommandGroup
            heading="Save"
          >
            <CommandItem
              value="save-typed-url"
              disabled={savingUrl}
              onSelect={() => {
                void saveOfferedUrl();
              }}
              className="palette-item"
            >
              <span className="palette-icon" aria-hidden>
                <Plus className="size-4" strokeWidth={1.7} />
              </span>
              <span className="palette-label">
                {savingUrl ? "Saving…" : `Save ${offerUrl}`}
              </span>
            </CommandItem>
            {saveError ? (
              <p className="px-2 py-1 text-[12px] text-danger" role="alert">
                {saveError}
              </p>
            ) : null}
          </CommandGroup>
        ) : null}

        {filteredGroups.length ? (
          <CommandGroup
            heading="Groups"
          >
            {filteredGroups.map((g) => (
              <CommandItem
                key={g.id}
                value={`group-${g.id}`}
                onSelect={() => {
                  onSelectGroup(g.id);
                  closePalette();
                }}
                className="palette-item min-w-0"
              >
                <span className="palette-icon" aria-hidden>
                  <Folder className="size-4" strokeWidth={1.7} />
                </span>
                <span className="palette-label min-w-0 truncate">{g.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {!loadingLinks && linkResults.length ? (
          <CommandGroup
            heading="Links"
          >
            {linkResults.map((link) => (
              <CommandItem
                key={link.id}
                value={`link-${link.id}`}
                onSelect={() => {
                  const origin =
                    document.activeElement instanceof HTMLElement
                      ? document.activeElement
                      : document.body;
                  if (onOpenLink) onOpenLink(link, origin);
                  else openLink(link.url);
                  closePalette();
                }}
                className="palette-item palette-item-link"
              >
                <SearchResultText
                  link={link}
                  groupLabel={searchResultGroupLabel(link.groupId, groups)}
                />
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {pages.length ? (
          <CommandGroup
            heading="Go to"
          >
            {pages.map((page) => {
              const Icon =
                page.id === "workspace"
                  ? LayoutGrid
                  : page.id === "settings"
                    ? Settings
                    : Trash2;
              return (
                <CommandItem
                  key={page.id}
                  value={`page-${page.id}`}
                  onSelect={() => {
                    router.push(page.href);
                    closePalette();
                  }}
                  className="palette-item"
                >
                  <span className="palette-icon" aria-hidden>
                    <Icon className="size-4" strokeWidth={1.7} />
                  </span>
                  <span className="palette-label">{page.label}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ) : null}
      </CommandList>
      )}
      {savedLink ? null : (
      <div className="palette-footer">
        <span className="palette-hint">
          <kbd className="palette-kbd palette-key" aria-hidden>
            <ArrowUp className="size-3" strokeWidth={2} />
          </kbd>
          <kbd className="palette-kbd palette-key" aria-hidden>
            <ArrowDown className="size-3" strokeWidth={2} />
          </kbd>
          Move
        </span>
        <span className="palette-hint">
          <kbd className="palette-kbd palette-key" aria-hidden>
            <CornerDownLeft className="size-3" strokeWidth={2} />
          </kbd>
          Open
        </span>
        <button
          type="button"
          onClick={() => {
            closePalette();
            openShortcutHelp();
          }}
          aria-label="Show keyboard shortcuts"
          className="palette-kbd palette-key palette-help min-h-11 min-w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_70%,transparent)] sm:min-h-8 sm:min-w-8"
        >
          ?
        </button>
      </div>
      )}
    </CommandDialog>
  );
}
