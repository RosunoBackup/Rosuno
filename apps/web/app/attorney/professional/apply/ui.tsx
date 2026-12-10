"use client";

// Small form building blocks of the application (DEV-001, the application
// redesign): one field shape for every input, so what is required, optional
// or wrong reads the same everywhere. Presentation only; no state of its own
// beyond what each control needs.

import { useId, type ReactNode } from "react";

import { StrokeIcon } from "../../../../src/presentation/stroke-icon.tsx";

export function CheckMark({ size = 14 }: { readonly size?: number }) {
  return (
    <StrokeIcon
      shapes={[{ d: "M5 12.5l4.5 4.5L19 7.5" }]}
      size={size}
      strokeWidth="2.4"
    />
  );
}

export type FieldTone = "required" | "optional" | "none";

// A labelled field: the label, whether it is required or optional, a hint,
// the control (given the ids to wire up) and the one error message.
export function Field({
  label,
  tone = "none",
  hint,
  error,
  children,
  className,
}: {
  readonly label: string;
  readonly tone?: FieldTone;
  readonly hint?: string;
  readonly error?: string | null;
  readonly children: (ids: {
    readonly id: string;
    readonly describedBy: string | undefined;
    readonly invalid: boolean;
  }) => ReactNode;
  readonly className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-err`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div
      className={`ap-field${error ? " is-invalid" : ""}${className ? ` ${className}` : ""}`}
    >
      <label className="ap-label" htmlFor={id}>
        <span>{label}</span>
        {tone === "optional" ? (
          <span className="ap-tag">Optional</span>
        ) : tone === "required" ? (
          <span className="ap-tag is-req">Required</span>
        ) : null}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint && !error ? (
        <p className="ap-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="ap-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// A quiet, accurate saving mark for one part of the page.
export function SavedMark({
  state,
}: {
  readonly state: "idle" | "saving" | "saved" | "error";
}) {
  if (state === "idle") {
    return null;
  }
  return (
    <span className={`ap-saved is-${state}`} role="status" aria-live="polite">
      {state === "saving" ? (
        "Saving…"
      ) : state === "saved" ? (
        <>
          <CheckMark size={12} /> Saved
        </>
      ) : (
        "Not saved yet"
      )}
    </span>
  );
}
