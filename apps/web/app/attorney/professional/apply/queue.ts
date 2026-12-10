"use client";

// The application's save queue (DEV-001, the application redesign).
//
// Every change the applicant makes becomes a job. Jobs of one group (a
// section's data) run one at a time, in order, so a slow save can never be
// overtaken by a later one; a job still waiting when a newer job of the same
// key arrives is replaced by it (typing saves the latest text once, not
// every keystroke). A failed job is retried with a short pause a few times
// before the applicant is told; nothing blocks the screen while jobs run.
// `flush` resolves when every queued job has finished, which is what
// Continue and Back wait for, and a page that is closed with changes still
// queued warns first.
//
// The queue holds no application data of its own: a job's result is handed
// to `onResult`, which applies the server's saved slice only when nothing
// newer in the same group is waiting (the slice then already includes it).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Failed, Saved } from "./result.ts";

export type SaveState = "idle" | "saving" | "error";

type Job<T> = {
  readonly key: string;
  readonly group: string;
  readonly run: () => Promise<Saved<T> | Failed>;
  readonly done: (result: Saved<T> | Failed, latest: boolean) => void;
  readonly resolve: (result: Saved<T> | Failed) => void;
  attempts: number;
};

const RETRY_PAUSES = [900, 2200];

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export type SaveQueue = {
  readonly state: SaveState;
  // The last failure's message, while the state is "error".
  readonly message: string | null;
  readonly enqueue: <T>(job: {
    readonly key: string;
    readonly group: string;
    readonly run: () => Promise<Saved<T> | Failed>;
    // Called with the outcome; `latest` is true when no newer job of the
    // group is waiting, so the slice can be applied without going backwards.
    readonly done: (result: Saved<T> | Failed, latest: boolean) => void;
  }) => Promise<Saved<T> | Failed>;
  readonly flush: () => Promise<void>;
  readonly pending: () => number;
  readonly dismiss: () => void;
};

export function useSaveQueue(): SaveQueue {
  const waiting = useRef<Job<unknown>[]>([]);
  const running = useRef<string[]>([]);
  const idle = useRef<(() => void)[]>([]);
  const [state, setState] = useState<SaveState>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const settle = useCallback(() => {
    if (waiting.current.length === 0 && running.current.length === 0) {
      setState((s) => (s === "error" ? s : "idle"));
      for (const wake of idle.current.splice(0)) {
        wake();
      }
    }
  }, []);

  const pump = useCallback(() => {
    for (const job of [...waiting.current]) {
      if (running.current.includes(job.group)) {
        continue;
      }
      waiting.current = waiting.current.filter((entry) => entry !== job);
      running.current.push(job.group);
      void (async () => {
        let result: Saved<unknown> | Failed;
        for (;;) {
          try {
            result = await job.run();
          } catch {
            result = {
              ok: false,
              kind: "unavailable",
              message: "That couldn't be saved just now.",
            };
          }
          const transient =
            !result.ok &&
            (result.kind === "unavailable" || result.kind === "busy");
          if (!transient || job.attempts >= RETRY_PAUSES.length) {
            break;
          }
          await wait(RETRY_PAUSES[job.attempts] ?? 2000);
          job.attempts += 1;
        }
        running.current = running.current.filter((g) => g !== job.group);
        const latest = !waiting.current.some((j) => j.group === job.group);
        job.done(result, latest);
        job.resolve(result);
        if (!result.ok) {
          setState("error");
          setMessage(result.message);
        } else if (
          waiting.current.length === 0 &&
          running.current.length === 0
        ) {
          setState("idle");
          setMessage(null);
        }
        pump();
        settle();
      })();
    }
  }, [settle]);

  const enqueue = useCallback<SaveQueue["enqueue"]>(
    (job) =>
      new Promise((resolve) => {
        // A waiting job of the same key is replaced by this newer one.
        const older = waiting.current.filter((entry) => entry.key === job.key);
        waiting.current = waiting.current.filter(
          (entry) => entry.key !== job.key,
        );
        for (const entry of older) {
          entry.resolve({
            ok: false,
            kind: "busy",
            message: "Replaced by a newer change.",
          });
        }
        waiting.current.push({
          key: job.key,
          group: job.group,
          run: job.run as Job<unknown>["run"],
          done: job.done as Job<unknown>["done"],
          resolve: resolve as Job<unknown>["resolve"],
          attempts: 0,
        });
        setState("saving");
        setMessage(null);
        pump();
      }),
    [pump],
  );

  const flush = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (waiting.current.length === 0 && running.current.length === 0) {
          resolve();
          return;
        }
        idle.current.push(resolve);
      }),
    [],
  );

  const pending = useCallback(
    () => waiting.current.length + running.current.length,
    [],
  );

  const dismiss = useCallback(() => {
    setState("idle");
    setMessage(null);
  }, []);

  // Closing the page with changes still queued asks first.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (waiting.current.length + running.current.length > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return useMemo(
    () => ({ state, message, enqueue, flush, pending, dismiss }),
    [state, message, enqueue, flush, pending, dismiss],
  );
}
