"use client";

import { useCallback, useEffect, useRef, useState, type RefObject, type SetStateAction } from "react";
import { loadStoryInputDraft, saveStoryInputDraft } from "@/lib/story-input-draft";

/** The composer is keyed by session, so cleanup always saves the departing session's text. */
export function useStoryInputDraft(sessionId: string, field?: RefObject<HTMLTextAreaElement | null>) {
  const [initial] = useState(() => loadStoryInputDraft(sessionId));
  const latest = useRef(initial);
  const occupied = useRef(/\S/.test(initial));
  const [hasDraft, setHasDraft] = useState(occupied.current);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saved = useRef(initial);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (saved.current === latest.current) return;
    saveStoryInputDraft(sessionId, latest.current);
    saved.current = latest.current;
  }, [sessionId]);
  const setDraft = useCallback((next: SetStateAction<string>, source?: HTMLTextAreaElement, composing = false) => {
    const value = typeof next === "function" ? next(latest.current) : next;
    const node = field?.current;
    if (node && node !== source && node.value !== value) node.value = value;
    latest.current = value;
    const filled = /\S/.test(value);
    if (occupied.current !== filled) {
      occupied.current = filled;
      setHasDraft(filled);
    }
    clearTimeout(timer.current);
    if (!value) flush();
    // Keep latest in memory; blur, pagehide, visibility change and unmount
    // still flush immediately. Avoid writing every intermediate IME syllable.
    else timer.current = setTimeout(flush, composing ? 2000 : value.length > 120 ? 950 : 350);
  }, [field, flush]);
  useEffect(() => {
    // Keyboard/candidate-bar resizes are layout events, not persistence boundaries.
    // Keep debounced saves plus blur (in the composer), navigation and unmount.
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [flush]);
  return { get draft() { return latest.current; }, latest, hasDraft, setDraft, flush };
}
