"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { Plus } from "lucide-react";
import { ThinkingOrb } from "thinking-orbs";
import MorphText from "@/components/MorphText";
import { ExtensionInstallCard } from "@/components/ExtensionInstallCard";
import { linkUrlDraftIssue, linkUrlIssue, type LinkApiRow } from "@/lib/links";
import { saveFailureMessage } from "@/lib/save-failure";
import { NOTE_DONE_LABEL, noteCountLabel, noteIssue, SAVE_NOTE_LABEL } from "@/lib/note-limit";
import { saveLinkNote } from "@/lib/save-link-note";
import { NoteCount } from "./NoteCount";
import { applyShellStroke, clearShellStroke } from "@/lib/card-vicinity-stroke";
import { FIELD_CLASS } from "./types";

type Props = {
  groupId: string | null;
  variant: "empty" | "end";
  /** Library empty is first-run. A group empty means other links already exist. */
  emptyMode?: "library" | "group";
  groupName?: string;
  onSaved: (link: LinkApiRow) => void;
  saveLink: (
    url: string,
    groupId: string,
  ) => Promise<{ ok: true; link: LinkApiRow } | { ok: false; error: string }>;
};

type Phase = "idle" | "saving" | "success" | "notes";

/** Curved arrow + “Paste” cue from compress.lochie.me, wired to the vault paste input. */
export default function PastePrompt({
  groupId,
  variant,
  emptyMode = "library",
  groupName = "this group",
  onSaved,
  saveLink,
}: Props) {
  const reduceMotion = useReducedMotion();
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [savedLink, setSavedLink] = useState<LinkApiRow | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const focusLinkRef = useRef(false);
  const saveGen = useRef(0);
  const savingRef = useRef(false);
  const savingNoteRef = useRef(false);
  const [savingNote, setSavingNote] = useState(false);

  const finishFlow = useCallback(async () => {
    if (savingNoteRef.current || !savedLink) return;
    savingNoteRef.current = true;
    setSavingNote(true);
    try {
      let finalLink = savedLink;
      const trimmed = notes.trim();
      if (trimmed) {
        const result = await saveLinkNote(savedLink.id, trimmed);
        if (!result.ok) {
          setError(result.error);
          notesRef.current?.focus();
          return;
        }
        finalLink = result.link;
      }
      setError(null);
      onSaved(finalLink);
      setUrl("");
      setNotes("");
      setSavedLink(null);
      savingRef.current = false;
      setPhase("idle");
    } finally {
      savingNoteRef.current = false;
      setSavingNote(false);
    }
  }, [notes, onSaved, savedLink]);

  useEffect(() => {
    if (phase !== "notes") return;
    const id = window.setTimeout(() => notesRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [phase]);

  useEffect(() => {
    if (phase !== "idle" || !focusLinkRef.current) return;
    focusLinkRef.current = false;
    inputRef.current?.focus();
  }, [phase]);

  const submit = async () => {
    if (savingRef.current) return;
    const trimmed = url.trim();
    const issue = linkUrlIssue(trimmed);
    if (issue) {
      setError(issue);
      inputRef.current?.focus();
      return;
    }
    if (!groupId) {
      setError("No group selected");
      return;
    }

    savingRef.current = true;
    const gen = ++saveGen.current;
    setPhase("saving");
    setError(null);

    try {
      const result = await saveLink(trimmed, groupId);
      if (gen !== saveGen.current) return;
      if (!result.ok) {
        setError(result.error);
        savingRef.current = false;
        focusLinkRef.current = true;
        setPhase("idle");
        return;
      }

      setPhase("success");
      setSavedLink(result.link);
      await new Promise((resolve) => setTimeout(resolve, 400));

      if (gen === saveGen.current) {
        setUrl("");
        setPhase("notes");
      }
    } catch {
      if (gen !== saveGen.current) return;
      setError(saveFailureMessage(null, true));
      savingRef.current = false;
      focusLinkRef.current = true;
      setPhase("idle");
    }
  };

  return (
    <div
      className={
        variant === "empty"
          ? "flex w-full flex-1 flex-col items-center justify-center px-4 py-16"
          : "mt-16 flex w-full flex-col items-center justify-center px-4 pb-8 pt-8"
      }
    >
      <div className="paste-prompt relative w-full max-w-[28rem]">
        <PasteArrow reduceMotion={!!reduceMotion} />

        <div
          className="mind-card-shell paste-prompt-dropzone group relative flex min-h-[10.5rem] flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border border-dashed border-border-strong bg-transparent px-5 py-8 text-muted transition-[border-color,color,transform] duration-[var(--duration-press)] ease-[var(--ease-out)] hover:border-foreground/40 hover:text-foreground"
          data-status={phase === "idle" ? "idle" : "busy"}
          data-dust-line
          onPointerMove={(e) => {
            applyShellStroke(e.currentTarget, e.clientX, e.clientY);
          }}
          onPointerLeave={(e) => {
            clearShellStroke(e.currentTarget);
          }}
        >
          <span className="mind-card-stroke" aria-hidden />

          {phase === "saving" || phase === "success" ? (
            <div className="relative z-[2] flex flex-col items-center justify-center gap-2">
              {phase === "success" ? (
                <>
                  <span
                    className="t-success-check"
                    data-state="in"
                    aria-hidden="true"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--success)"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="size-10"
                    >
                      <path
                        d="M20 6L9 17L4 12"
                        style={{ strokeDasharray: 24, strokeDashoffset: 24 }}
                      />
                    </svg>
                  </span>
                  <span className="text-[12px] font-medium text-success">
                    Link added!
                  </span>
                </>
              ) : (
                <ThinkingOrb state="searching" size={64} speed={0.95} />
              )}
            </div>
          ) : phase === "notes" ? (
            <div className="relative z-[2] flex w-full flex-col gap-2">
              <label htmlFor="paste-save-note" className="text-[11px] text-muted">
                Add a note
              </label>
              <textarea
                ref={notesRef}
                id="paste-save-note"
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  setError(noteIssue(e.target.value));
                }}
                placeholder="What should you remember?"
                rows={2}
                aria-invalid={error ? true : undefined}
                aria-describedby={
                  [noteCountLabel(notes) ? "paste-note-count" : null, error ? "paste-note-error" : null]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                className={`${FIELD_CLASS} resize-none`}
              />
              <NoteCount notes={notes} id="paste-note-count" />
              <button
                type="button"
                onClick={() => void finishFlow()}
                disabled={savingNote || Boolean(noteIssue(notes))}
                aria-busy={savingNote || undefined}
                className="inline-flex h-8 items-center justify-center self-start rounded-full bg-pill-active px-3 text-[13px] font-medium text-pill-active-fg transition-[transform,opacity] duration-[var(--duration-press)] ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
              >
                <MorphText duration={220}>
                  {savingNote ? "Saving…" : notes.trim() ? SAVE_NOTE_LABEL : NOTE_DONE_LABEL}
                </MorphText>
              </button>
              {error ? (
                <p id="paste-note-error" className="text-[11px] text-danger" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          ) : (
            <form
              className="relative z-[2] flex w-full flex-col items-center gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              {variant === "empty" && emptyMode === "group" ? (
                <div className="flex w-full min-w-0 flex-col items-center gap-3 text-center">
                  <div className="space-y-1">
                    <p
                      role="status"
                      className="max-w-full text-[13px] text-foreground [overflow-wrap:anywhere]"
                      title={groupName}
                    >
                      Nothing in {groupName} yet
                    </p>
                    <p className="text-[12px] text-muted">
                      Paste a link to add it here. You can move it later.
                    </p>
                  </div>
                  <Link
                    href="/?group=all"
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-pill px-3 text-[13px] font-medium text-foreground transition-[transform,opacity] duration-[var(--duration-press)] ease-[var(--ease-out)] hover:bg-pill-hover active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_70%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:min-h-8"
                  >
                    See all links
                  </Link>
                </div>
              ) : (
                <p className="text-center text-[13px] text-muted" role="status">
                  <span className="relative inline-block text-foreground">
                    Save webpages
                  </span>{" "}
                  worth coming back to.
                </p>
              )}
              <div className="flex w-full items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setError(linkUrlDraftIssue(e.target.value));
                  }}
                  placeholder="Paste a link to save"
                  aria-label="Link"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "paste-url-error" : undefined}
                  disabled={!groupId}
                  className={`${FIELD_CLASS} flex-1`}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                />
                <button
                  type="submit"
                  disabled={!url.trim() || !groupId || Boolean(linkUrlDraftIssue(url))}
                  className="flex size-11 min-w-11 items-center justify-center rounded-full bg-pill-active text-pill-active-fg transition-[transform,opacity] duration-[160ms] ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_oklch,var(--focus)_70%,transparent)] focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 sm:size-[38px] sm:min-w-[38px]"
                  aria-label="Add link"
                >
                  <Plus className="size-4" strokeWidth={2.5} />
                </button>
              </div>
              {error ? (
                <p id="paste-url-error" className="w-full text-left text-[11px] text-danger" role="alert">
                  {error}
                </p>
              ) : null}
            </form>
          )}
        </div>

        {variant === "empty" && phase === "idle" && emptyMode === "library" ? (
          <>
            <ol className="mx-auto mt-4 max-w-[28rem] space-y-1.5 text-left text-[12px] text-subtle">
              <li>1. Paste a link. It lands in All, so you can sort it later.</li>
              <li>2. Name a group when a set of links belongs together.</li>
              <li>3. Or save the current tab from the Chrome extension.</li>
            </ol>
            <ExtensionInstallCard variant="empty" />
          </>
        ) : null}
      </div>
    </div>
  );
}

function PasteArrow({ reduceMotion }: { reduceMotion: boolean }) {
  return (
    <svg
      className="paste-prompt-arrow pointer-events-none absolute right-full mr-6 hidden overflow-visible md:block"
      width="110"
      height="71"
      viewBox="0 0 110 71"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      {/* Label first, then arrow draws out from it toward the dropzone */}
      <motion.g
        initial={
          reduceMotion
            ? { scale: 1, opacity: 1, rotate: -3.93 }
            : { scale: 0.8, opacity: 0, rotate: 0 }
        }
        animate={{ scale: 1, opacity: 1, rotate: -3.93 }}
        transition={
          reduceMotion
            ? { duration: 0 }
            : {
                delay: 0.1,
                type: "spring",
                mass: 0.04,
                stiffness: 20,
                damping: 0.5,
                velocity: 8,
              }
        }
        style={{ transformOrigin: "36px 14px" }}
      >
        <text
          x="0"
          y="18"
          fill="currentColor"
          className="text-foreground"
          style={{
            fontFamily:
              "var(--font-display), ui-sans-serif, system-ui, sans-serif",
            fontSize: "13px",
            fontWeight: 500,
            letterSpacing: "-0.01em",
          }}
        >
          save now
        </text>
      </motion.g>
      <motion.path
        d="M53.6593 26.2516C52.4551 32.5065 50.2839 53.3288 62.6499 52.8658C66.1523 52.7347 71.5266 48.3861 69.2462 44.3612C66.2053 38.9941 59.7072 45.2658 59.1662 49.1103C57.7409 59.2382 68.6314 67.5149 77.3631 69.3907C84.6958 70.9659 92.4421 68.6904 99.0565 65.618C102.159 64.1768 104.161 61.5969 107.07 60.0399C111.572 57.6311 106.851 63.0701 105.925 65.6942C104.033 71.056 106.835 62.2544 107.499 60.4096C108.593 57.3657 100.528 56.6824 97.5443 55.9248"
        stroke="currentColor"
        className="text-foreground"
        strokeWidth="2"
        strokeLinecap="round"
        initial={
          reduceMotion
            ? { strokeDasharray: 200, strokeDashoffset: 400 }
            : { strokeDasharray: 200, strokeDashoffset: 600 }
        }
        animate={
          reduceMotion
            ? { strokeDasharray: 200, strokeDashoffset: 400 }
            : { strokeDasharray: [200, 200], strokeDashoffset: [600, 400] }
        }
        transition={
          reduceMotion
            ? { duration: 0 }
            : { delay: 0.55, duration: 1, ease: "easeOut" }
        }
      />
    </svg>
  );
}
