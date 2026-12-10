"use client";

// The attorney application (DEV-001, the application redesign).
//
// One screen that keeps its own copy of the saved application and talks to
// the server only to save. Four steps (personal information, professional
// credentials, practice areas, verify and submit), one at a time, with a
// progress rail on a computer and a compact bar on a phone. Everything saves
// as it is chosen or typed (queue.ts): there is no Save button, a small
// "Saved" mark tells the truth about the last change, Continue waits for
// anything still saving and says plainly what is missing instead of
// guessing. The browser's own Back button, a refresh, signing out and coming
// back, or closing the page all return to the saved application: the server
// is the only source the screen is built from.

import { useRouter } from "next/navigation";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { AppLink } from "../../../../src/presentation/app-link.tsx";
import { StepContent } from "./steps.tsx";
import type { ApplyModel } from "./model.ts";
import { useSaveQueue, type SaveQueue } from "./queue.ts";
import {
  APPLY_STEPS,
  STEP_TITLES,
  blockersOf,
  stepStatesOf,
  type ApplyStep,
  type Blocker,
} from "./readiness.ts";
import { answerOf, type Failed, type Saved } from "./result.ts";
import { CheckMark } from "./ui.tsx";
import { savePersonal } from "./actions.ts";
import { Context, type ApplyContext, type Patch } from "./context.ts";

const hrefOf = (step: ApplyStep) => `/attorney/professional?section=${step}`;

function stepFromUrl(): ApplyStep | null {
  const value = new URLSearchParams(window.location.search).get("section");
  return (APPLY_STEPS as readonly string[]).includes(value ?? "")
    ? (value as ApplyStep)
    : null;
}

function firstOpenStep(model: ApplyModel): ApplyStep {
  const states = stepStatesOf(model);
  return APPLY_STEPS.find((step) => states[step] !== "done") ?? "submit";
}

function summaryOf(model: ApplyModel, step: ApplyStep): string {
  switch (step) {
    case "personal":
      return model.details.displayName.trim() === ""
        ? "Your name"
        : model.details.displayName;
    case "credentials":
      return model.licences.length === 0
        ? "Bar admissions"
        : `${model.licences.length} ${model.licences.length === 1 ? "admission" : "admissions"}`;
    case "practice-areas": {
      const count =
        model.areas === null
          ? 0
          : new Set([
              ...model.areas.drafts.map((d) => d.practiceAreaId),
              ...model.areas.held.map((h) => h.practiceAreaId),
            ]).size;
      return count === 0 ? "What you handle" : `${count} chosen`;
    }
    default:
      return "Identity and review";
  }
}

export function ApplicationFlow({
  initial,
  start,
}: {
  readonly initial: ApplyModel;
  // The step the address named, else null (the first one still to finish).
  readonly start: ApplyStep | null;
}) {
  const router = useRouter();
  const queue = useSaveQueue();
  const [model, setModel] = useState(initial);
  const modelRef = useRef(initial);
  const flushers = useRef<Array<() => void>>([]);
  const [step, setStep] = useState<ApplyStep>(
    () => start ?? firstOpenStep(initial),
  );
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const stage = useRef<HTMLDivElement | null>(null);

  const patch = useCallback<Patch>((change) => {
    const next = change(modelRef.current);
    modelRef.current = next;
    setModel(next);
  }, []);

  const onFlush = useCallback((flush: () => void) => {
    flushers.current = [...flushers.current, flush];
    return () => {
      flushers.current = flushers.current.filter((f) => f !== flush);
    };
  }, []);

  const save = useCallback<ApplyContext["save"]>(
    (job) =>
      queue.enqueue({
        key: job.key,
        group: job.group,
        run: async () => answerOf(await job.run()),
        // A group's jobs run in order, so each slice is newer than the last.
        done: (result) => {
          if (result.ok) {
            patch(job.apply(result.slice));
          }
        },
      }),
    [queue, patch],
  );

  // A name that starts from the account is saved straight away, wherever
  // the application is opened, so it is never missing at the end.
  useEffect(() => {
    const first = initial.account.firstName;
    const last = initial.account.lastName;
    const suggested = `${first} ${last}`.trim();
    if (initial.details.displayName === "" && suggested !== "") {
      void save({
        key: "personal",
        group: "personal",
        run: () =>
          savePersonal({
            displayName: suggested,
            years: initial.details.years,
          }),
        apply: (slice) => (m) => ({ ...m, ...slice }),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The address names the step, so the browser's Back and a refresh work.
  useEffect(() => {
    const onPop = () =>
      setStep(stepFromUrl() ?? firstOpenStep(modelRef.current));
    window.addEventListener("popstate", onPop);
    if (stepFromUrl() === null) {
      window.history.replaceState(window.history.state, "", hrefOf(step));
    }
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const blockers = useMemo(() => blockersOf(model), [model]);
  const states = useMemo(() => stepStatesOf(model), [model]);

  const settle = useCallback(async () => {
    for (const flush of [...flushers.current]) {
      flush();
    }
    await queue.flush();
  }, [queue]);

  const go = useCallback((target: ApplyStep, push = true) => {
    setShowErrors(false);
    setStep(target);
    if (push) {
      window.history.pushState(window.history.state, "", hrefOf(target));
    }
    stage.current?.scrollIntoView({ block: "start" });
    window.scrollTo({ top: 0 });
  }, []);

  // Leaving a step waits for what is still saving, then moves on; Continue
  // names what the step still needs instead of moving.
  const next = useCallback(async () => {
    await settle();
    const left = blockersOf(modelRef.current).filter((b) => b.step === step);
    if (left.length > 0) {
      setShowErrors(true);
      requestAnimationFrame(() => {
        const first = document.querySelector<HTMLElement>(
          ".ap-field.is-invalid input, .ap-field.is-invalid select, .ap-drop.is-error .ap-drop-frame, [data-ap-missing]",
        );
        first?.focus({ preventScroll: false });
        first?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      return;
    }
    const index = APPLY_STEPS.indexOf(step);
    const target = APPLY_STEPS[index + 1];
    if (target !== undefined) {
      go(target);
    }
  }, [settle, step, go]);

  const back = useCallback(async () => {
    await settle();
    const index = APPLY_STEPS.indexOf(step);
    const target = APPLY_STEPS[index - 1];
    if (target !== undefined) {
      go(target);
    }
  }, [settle, step, go]);

  const jump = useCallback(
    async (target: ApplyStep) => {
      await settle();
      go(target);
    },
    [settle, go],
  );

  const context = useMemo<ApplyContext>(
    () => ({
      model,
      modelRef,
      patch,
      queue,
      save,
      onFlush,
      showErrors,
      go: (target) => void jump(target),
      blockers,
    }),
    [model, patch, queue, save, onFlush, showErrors, jump, blockers],
  );

  const position = APPLY_STEPS.indexOf(step);
  const last = step === "submit";

  return (
    <Context.Provider value={context}>
      <div className="ap" ref={stage}>
        <header className="ap-top">
          <h1 className="ap-title">Your application</h1>
          <p className="ap-top-note">
            <span className="ap-top-count">
              Step {position + 1} of {APPLY_STEPS.length}
            </span>
            <SaveLine />
          </p>
        </header>
        <div className="ap-bar" aria-hidden="true">
          {APPLY_STEPS.map((id, index) => (
            <span
              key={id}
              className={`ap-bar-seg${index < position ? " is-done" : ""}${index === position ? " is-now" : ""}`}
            />
          ))}
        </div>
        <div className="ap-shell">
          <nav className="ap-rail" aria-label="Application steps">
            <ol>
              {APPLY_STEPS.map((id, index) => {
                const state = states[id];
                const current = id === step;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      className={`ap-rail-item${current ? " is-current" : ""}${state === "done" && !current ? " is-done" : ""}${state === "attention" ? " is-attention" : ""}`}
                      aria-current={current ? "step" : undefined}
                      onClick={() => void jump(id)}
                    >
                      <span className="ap-rail-node">
                        {state === "done" ? <CheckMark size={12} /> : index + 1}
                      </span>
                      <span className="ap-rail-text">
                        <b>{STEP_TITLES[id]}</b>
                        <span>{summaryOf(model, id)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="ap-rail-foot">
              <SaveLine long />
            </p>
          </nav>
          <main className="ap-sheet" aria-labelledby="ap-step-title">
            <StepContent
              step={step}
              sending={sending}
              onSend={() => setSending(true)}
              onSent={() => router.push("/attorney/application")}
              onFailed={() => setSending(false)}
            />
            <footer className="ap-actions">
              {position > 0 ? (
                <button
                  type="button"
                  className="ap-btn is-quiet"
                  onClick={() => void back()}
                >
                  Back
                </button>
              ) : (
                <span />
              )}
              {last ? null : (
                <button
                  type="button"
                  className="ap-btn is-primary"
                  onClick={() => void next()}
                >
                  Continue
                </button>
              )}
            </footer>
          </main>
        </div>
        <p className="ap-help">
          Questions? Read <AppLink href="/help">Help</AppLink>.
        </p>
      </div>
    </Context.Provider>
  );
}

// The one honest saving line: Saving…, All changes saved, or the problem.
function SaveLine({ long = false }: { readonly long?: boolean }): ReactNode {
  const { queue } = useApplyOptional();
  if (queue === null) {
    return null;
  }
  const { state, message } = queue;
  return (
    <span className={`ap-save is-${state}`} role="status" aria-live="polite">
      {state === "saving" ? (
        "Saving…"
      ) : state === "error" ? (
        <>
          {message ?? "Couldn't save."}{" "}
          <button type="button" className="ap-link" onClick={queue.dismiss}>
            Dismiss
          </button>
        </>
      ) : (
        <>
          <CheckMark size={12} />
          {long ? " Saved as you go" : " Saved"}
        </>
      )}
    </span>
  );
}

// The save line is drawn above the context provider's children too, so it
// reads the context without throwing when drawn in the header.
function useApplyOptional(): { readonly queue: SaveQueue | null } {
  const value = useContext(Context);
  return { queue: value === null ? null : value.queue };
}
