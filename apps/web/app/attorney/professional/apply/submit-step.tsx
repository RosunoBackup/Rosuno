"use client";

// Step 4 of the application: identity, review and submission (DEV-001, the
// application redesign).
//
// Identity: per jurisdiction Rosuno asks about, the applicant picks a
// document type (and a date of birth where one is asked), which saves
// together; the front, and the back only for types that need one, are then
// uploaded by choosing a file. A saved document is recognised from the
// server's record, never asked for again. Review: a plain summary of what
// was saved, the exact items still missing, and one Submit button that is
// enabled only when nothing required is missing.

import { useState } from "react";

import {
  previewIdentityFile,
  saveIdentityDetails,
  submitApplication,
  uploadIdentitySide,
} from "./actions.ts";
import { DocumentDrop } from "./document-drop.tsx";
import { useApply } from "./context.ts";
import { identityGap } from "./readiness.ts";
import { CheckMark, Field } from "./ui.tsx";
import type { IdentityEntry } from "../../../../src/application/attorney-identity.ts";

const group = "identity";

function IdentityBlock({ entry }: { readonly entry: IdentityEntry }) {
  const { save, showErrors, modelRef, model } = useApply();
  const item = entry.item;
  const [idType, setIdType] = useState(item?.idType ?? "");
  const [dob, setDob] = useState(item?.dateOfBirth ?? "");
  const [error, setError] = useState<string | null>(null);
  const type = entry.idTypes.find((t) => t.code === idType);
  const locked =
    !model.editable ||
    (item !== null &&
      item.state !== "draft" &&
      item.state !== "information_requested");
  const gap = identityGap(entry);

  const commit = (nextType: string, nextDob: string) => {
    if (nextType === "" || (entry.dateOfBirthRequired && nextDob === "")) {
      return;
    }
    void save({
      key: `identity-${entry.jurisdictionId}`,
      group,
      run: () =>
        saveIdentityDetails({
          jurisdictionId: entry.jurisdictionId,
          idType: nextType,
          dateOfBirth: nextDob,
        }),
      apply: (slice) => (m) => ({ ...m, identity: slice.identity }),
    }).then((result) => setError(result.ok ? null : result.message));
  };

  const documentOf = (side: "front" | "back") => {
    const found = item?.documents.find((d) => d.side === side);
    return found === undefined
      ? null
      : { resourceId: found.resourceId, mimeType: null, byteSize: null };
  };

  const upload = (side: "front" | "back") => async (file: File) => {
    const current = modelRef.current.identity.find(
      (e) => e.jurisdictionId === entry.jurisdictionId,
    )?.item;
    if (current === null || current === undefined) {
      return "Choose a document type first.";
    }
    const form = new FormData();
    form.set("item", current.id);
    form.set("side", side);
    form.set("document", file);
    const result = await save({
      key: `identity-${entry.jurisdictionId}-${side}`,
      group,
      run: () => uploadIdentitySide(form),
      apply: (slice) => (m) => ({ ...m, identity: slice.identity }),
    });
    return result.ok ? null : result.message;
  };

  const preview = async (resourceId: string) => {
    const got = await previewIdentityFile({ resourceId });
    return "ok" in got && got.ok
      ? { mimeType: got.mimeType, base64: got.base64 }
      : null;
  };

  const missing = showErrors && gap !== null;

  return (
    <div
      className="ap-card ap-stack"
      data-ap-missing={missing ? "" : undefined}
    >
      <div className="ap-card-head">
        <h3 className="ap-h3">
          {entry.jurisdictionName} identity
          {gap === null ? (
            <span className="ap-ok">
              <CheckMark size={12} /> Complete
            </span>
          ) : null}
        </h3>
        <span className="ap-tag is-req">Required</span>
      </div>
      {item?.staffNote ? (
        <p className="ap-note">Rosuno asks: {item.staffNote}</p>
      ) : null}
      <div className="ap-grid2">
        <Field
          label="Document type"
          tone="required"
          error={missing && item === null ? "Choose a document type." : null}
        >
          {({ id, describedBy, invalid }) => (
            <select
              id={id}
              className="ap-input ap-select"
              value={idType}
              disabled={locked}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setIdType(value);
                commit(value, dob);
              }}
            >
              <option value="">Choose…</option>
              {entry.idTypes.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {entry.dateOfBirthRequired ? (
          <Field
            label="Date of birth"
            tone="required"
            error={
              missing && item !== null && item.dateOfBirth === null
                ? "Add your date of birth."
                : null
            }
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                className="ap-input"
                type="date"
                value={dob}
                disabled={locked}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => {
                  setDob(event.currentTarget.value);
                  commit(idType, event.currentTarget.value);
                }}
              />
            )}
          </Field>
        ) : null}
      </div>
      {error !== null ? (
        <p className="ap-error" role="alert">
          {error}
        </p>
      ) : null}
      {item !== null && type !== undefined ? (
        <div className={`ap-sides${type.backRequired ? " is-two" : ""}`}>
          <DocumentDrop
            title={type.backRequired ? "Front" : "Document"}
            saved={documentOf("front")}
            disabled={locked}
            invalid={missing && documentOf("front") === null}
            onUpload={upload("front")}
            onPreview={preview}
          />
          {type.backRequired ? (
            <DocumentDrop
              title="Back"
              saved={documentOf("back")}
              disabled={locked}
              invalid={missing && documentOf("back") === null}
              onUpload={upload("back")}
              onPreview={preview}
            />
          ) : null}
        </div>
      ) : (
        <p className="ap-sub">
          Choose your document type
          {entry.dateOfBirthRequired ? " and date of birth" : ""} to add the
          document.
        </p>
      )}
    </div>
  );
}

export function SubmitStep({
  sending,
  onSend,
  onSent,
  onFailed,
}: {
  readonly sending: boolean;
  readonly onSend: () => void;
  readonly onSent: () => void;
  readonly onFailed: () => void;
}) {
  const { model, blockers, queue, go } = useApply();
  const [error, setError] = useState<string | null>(null);
  const ready = blockers.length === 0 && model.editable;
  const areaCount =
    model.areas === null
      ? 0
      : new Set([
          ...model.areas.drafts.map((d) => d.practiceAreaId),
          ...model.areas.held.map((h) => h.practiceAreaId),
        ]).size;

  const send = async () => {
    onSend();
    setError(null);
    await queue.flush();
    const result = await submitApplication();
    if ("ok" in result && result.ok) {
      onSent();
    } else {
      setError(
        "message" in result
          ? result.message
          : "Confirm it's you again, then submit.",
      );
      onFailed();
    }
  };

  return (
    <section className="ap-step" aria-labelledby="ap-step-title">
      <div className="ap-head">
        <h2 id="ap-step-title" className="ap-h2">
          Verify and submit
        </h2>
        <p className="ap-lead">
          Confirm your identity, check your application, and send it to Rosuno.
        </p>
      </div>

      {model.identity.length === 0 ? (
        <div className="ap-card">
          <p className="ap-sub">
            {model.licences.length === 0
              ? "Identity verification applies to the states where you're admitted. Add a bar admission first."
              : "No identity verification is needed for your states."}
          </p>
        </div>
      ) : (
        model.identity.map((entry) => (
          <IdentityBlock key={entry.jurisdictionId} entry={entry} />
        ))
      )}

      <div className="ap-card ap-stack">
        <h3 className="ap-h3">Your application</h3>
        <dl className="ap-review">
          <div>
            <dt>Name</dt>
            <dd>{model.details.displayName || "Not added"}</dd>
          </div>
          <div>
            <dt>Admissions</dt>
            <dd>
              {model.licences.length === 0
                ? "None added"
                : model.licences
                    .map((l) => `${l.jurisdiction} ${l.number}`.trim())
                    .join(", ")}
            </dd>
          </div>
          <div>
            <dt>Practice areas</dt>
            <dd>{areaCount === 0 ? "None chosen" : `${areaCount} chosen`}</dd>
          </div>
        </dl>
        {blockers.length > 0 ? (
          <div className="ap-todo">
            <p className="ap-label">
              <span>Still needed before you can submit</span>
            </p>
            <ul>
              {blockers.map((b) => (
                <li key={b.key}>
                  <button
                    type="button"
                    className="ap-link"
                    onClick={() => go(b.step)}
                  >
                    {b.text}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="ap-ok">
            <CheckMark size={12} /> Everything required is in.
          </p>
        )}
        {error !== null ? (
          <p className="ap-error" role="alert">
            {error}
          </p>
        ) : null}
        <div>
          <button
            type="button"
            className="ap-btn is-primary"
            disabled={!ready || sending}
            onClick={() => void send()}
          >
            {sending ? "Submitting…" : "Submit application"}
          </button>
        </div>
        <p className="ap-sub">
          Rosuno reviews your application and emails you. You can follow its
          progress from your workspace.
        </p>
      </div>
    </section>
  );
}
