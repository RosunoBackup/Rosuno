"use client";

// The review desk's small forms (DEV-001, platform design standard).
//
// QuickVerify records one licence or insurance check in a single step: the
// reviewer says what the source showed; the source type, the time of the
// check and the reviewer are recorded for them, through the same action as
// the full evidence form, which still decides everything on the server.
// RequestMore reveals the existing information request only when asked for.

import { useActionState, useRef, useState, type ReactNode } from "react";

import {
  INITIAL_STAFF_STATE,
  type LicenceStatusChoices,
  type StaffActionState,
} from "../../../src/application/staff-verification.ts";
import {
  Alert,
  SubmitButton,
} from "../../../src/presentation/design-system.tsx";
import {
  localFieldOf,
  utcFieldOf,
} from "../../../src/presentation/local-datetime.ts";
import { recordEvidence } from "./actions.ts";

type Choice = {
  readonly key: string;
  readonly label: string;
  readonly result: "matches" | "discrepancy" | "not_found";
  readonly status: string | null;
};

function choicesOf(
  kind: string,
  statuses: LicenceStatusChoices | null,
): readonly Choice[] {
  const out: Choice[] = [];
  if (kind === "license" && statuses !== null) {
    for (const status of statuses.qualifying) {
      out.push({
        key: `ok:${status}`,
        label: `Verified · ${status}`,
        result: "matches",
        status,
      });
    }
    for (const status of statuses.other) {
      out.push({
        key: `other:${status}`,
        label: `Found, but ${status}`,
        result: "matches",
        status,
      });
    }
  } else {
    out.push({
      key: "ok",
      label: "Verified",
      result: "matches",
      status: kind === "license" ? "" : null,
    });
  }
  out.push({
    key: "mismatch",
    label: "Doesn’t match what they entered",
    result: "discrepancy",
    status: kind === "license" ? "" : null,
  });
  out.push({
    key: "none",
    label: "No record found",
    result: "not_found",
    status: kind === "license" ? "" : null,
  });
  return out;
}

export function QuickVerify({
  kind,
  id,
  statuses,
  idPrefix,
  reference,
}: {
  readonly kind: "license" | "insurance" | string;
  readonly id: string;
  readonly statuses: LicenceStatusChoices | null;
  readonly idPrefix: string;
  // The record at the source: the number or name the applicant gave.
  readonly reference: string;
}) {
  const [state, formAction, pending] = useActionState<
    StaffActionState,
    FormData
  >(recordEvidence, INITIAL_STAFF_STATE);
  const choices = choicesOf(kind, statuses);
  const [chosen, setChosen] = useState("");
  const [typed, setTyped] = useState("");
  const checked = useRef<HTMLInputElement>(null);
  const pick = choices.find((choice) => choice.key === chosen) ?? null;
  const freeStatus =
    kind === "license" && statuses === null && pick?.result === "matches";
  const observed =
    pick === null || pick.status === null
      ? null
      : freeStatus
        ? typed
        : pick.status;
  return (
    <form
      action={formAction}
      className="dk-verify"
      onSubmit={() => {
        // The time of the check is the moment it is recorded.
        if (checked.current !== null) {
          checked.current.value = utcFieldOf(
            localFieldOf(new Date().toISOString()),
          );
        }
      }}
    >
      <input type="hidden" name="claim" value={`${kind}:${id}`} />
      <input type="hidden" name="source_kind" value="official_record" />
      <input type="hidden" name="source_reference" value={reference} />
      <input type="hidden" name="result" value={pick?.result ?? ""} />
      <input ref={checked} type="hidden" name="checked_at" defaultValue="" />
      {observed === null ? null : (
        <input type="hidden" name="observed_status" value={observed} />
      )}
      <label className="dk-verify-field" htmlFor={`${idPrefix}-result`}>
        <span className="dk-verify-label">What does the source show?</span>
        <select
          id={`${idPrefix}-result`}
          className="dk-select"
          value={chosen}
          onChange={(event) => setChosen(event.currentTarget.value)}
          required
        >
          <option value="" disabled>
            Choose
          </option>
          {choices.map((choice) => (
            <option key={choice.key} value={choice.key}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      {freeStatus ? (
        <label className="dk-verify-field" htmlFor={`${idPrefix}-status`}>
          <span className="dk-verify-label">
            Status as the source states it
          </span>
          <input
            id={`${idPrefix}-status`}
            className="dk-input"
            value={typed}
            maxLength={40}
            onChange={(event) => setTyped(event.currentTarget.value)}
          />
        </label>
      ) : null}
      <label className="dk-verify-field" htmlFor={`${idPrefix}-note`}>
        <span className="dk-verify-label">Note (optional)</span>
        <input
          id={`${idPrefix}-note`}
          className="dk-input"
          name="summary"
          maxLength={2000}
        />
      </label>
      <SubmitButton variant="primary" disabled={pending || pick === null}>
        Record
      </SubmitButton>
      {state.status === "recorded" ? (
        <p className="dk-ok" role="status">
          Recorded.
        </p>
      ) : state.status === "idle" ? null : (
        <Alert tone="warning" title="That didn’t go through" role="alert">
          {state.status === "invalid"
            ? (Object.values(state.fieldErrors).flat()[0] ??
              "Check the answer and try again.")
            : state.status === "locked"
              ? "This record can’t take a check right now."
              : "Check the answer and try again."}
        </Alert>
      )}
    </form>
  );
}

// A section revealed only when asked for (progressive disclosure).
export function Reveal({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="dk-reveal">
      <button
        type="button"
        className="btn btn-line btn-sm"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open ? <div className="dk-reveal-body">{children}</div> : null}
    </div>
  );
}
