"use client";

// Typing saves as it goes (DEV-001, the application redesign): a field calls
// `schedule` on every change, the save runs after a short pause, on blur
// (`now`), when the step is left, and when Continue is pressed (the flow
// asks every field to save what it holds first). A field that has nothing
// unsaved does nothing.

import { useCallback, useEffect, useRef } from "react";

import { useApply } from "./context.ts";

export function useCommit(commit: () => void, delay = 700) {
  const { onFlush } = useApply();
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const latest = useRef(commit);
  latest.current = commit;

  const now = useCallback(() => {
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
    }
    if (dirty.current) {
      dirty.current = false;
      latest.current();
    }
  }, []);

  const schedule = useCallback(() => {
    dirty.current = true;
    if (timer.current !== undefined) {
      window.clearTimeout(timer.current);
    }
    timer.current = window.setTimeout(now, delay);
  }, [now, delay]);

  useEffect(() => onFlush(now), [onFlush, now]);
  useEffect(() => now, [now]);

  return { schedule, now };
}
