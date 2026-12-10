"use client";

// What every step of the application reaches through one context (DEV-001,
// the application redesign): the model, the save queue and the helpers. Kept
// apart from the flow so the steps never import the flow that imports them.

import { createContext, useContext } from "react";

import type { ApplyModel } from "./model.ts";
import type { SaveQueue } from "./queue.ts";
import type { ApplyStep, Blocker } from "./readiness.ts";
import type { Failed, Saved } from "./result.ts";

export type Patch = (change: (model: ApplyModel) => ApplyModel) => void;

export type ApplyContext = {
  readonly model: ApplyModel;
  readonly modelRef: { readonly current: ApplyModel };
  readonly patch: Patch;
  readonly queue: SaveQueue;
  // Runs a save as a queued job; applies its slice when it is the latest.
  readonly save: <T>(job: {
    readonly key: string;
    readonly group: string;
    readonly run: () => Promise<
      Saved<T> | Failed | { readonly status?: string }
    >;
    readonly apply: (slice: T) => (model: ApplyModel) => ApplyModel;
  }) => Promise<Saved<T> | Failed>;
  // A field that holds typed text registers how to save it now (on Continue).
  readonly onFlush: (flush: () => void) => () => void;
  readonly showErrors: boolean;
  readonly go: (step: ApplyStep) => void;
  readonly blockers: readonly Blocker[];
};

export const Context = createContext<ApplyContext | null>(null);

export function useApply(): ApplyContext {
  const value = useContext(Context);
  if (value === null) {
    throw new Error("The application context is missing.");
  }
  return value;
}
