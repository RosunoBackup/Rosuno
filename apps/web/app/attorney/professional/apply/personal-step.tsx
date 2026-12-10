"use client";

// Step 1 of the application: personal information (DEV-001, the application
// redesign). Only what Rosuno needs to know who is applying: the name
// clients will see (starts from the account's own name and is saved at once,
// so it is never lost) and years in practice. The account's name and email
// come from registration and are shown, not asked again.

import { useEffect, useRef, useState } from "react";

import { savePersonal } from "./actions.ts";
import { useApply } from "./context.ts";
import { useCommit } from "./hooks.ts";
import { Field, SavedMark } from "./ui.tsx";

export function PersonalStep() {
  const { model, save, showErrors } = useApply();
  const suggested =
    `${model.account.firstName} ${model.account.lastName}`.trim();
  const [name, setName] = useState(model.details.displayName || suggested);
  const [years, setYears] = useState(model.details.years);
  const [error, setError] = useState<{ name?: string; years?: string }>({});
  const [mark, setMark] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const values = useRef({ name, years });
  values.current = { name, years };

  const commit = () => {
    const { name: nameNow, years: yearsNow } = values.current;
    setMark("saving");
    void save({
      key: "personal",
      group: "personal",
      run: () =>
        savePersonal({ displayName: nameNow.trim(), years: yearsNow.trim() }),
      apply: (slice) => (model) => ({ ...model, ...slice }),
    }).then((result) => {
      if (result.ok) {
        setMark("saved");
        setError({});
      } else if (result.kind === "invalid") {
        setMark("error");
        setError({
          name: result.fieldErrors?.display_name,
          years: result.fieldErrors?.years_experience,
        });
      } else if (result.message !== "Replaced by a newer change.") {
        setMark("error");
      }
    });
  };
  const { schedule, now } = useCommit(commit);

  // A name that starts from the account is saved straight away.
  useEffect(() => {
    if (model.details.displayName === "" && suggested !== "") {
      commit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const missing = showErrors && name.trim() === "";

  return (
    <section className="ap-step" aria-labelledby="ap-step-title">
      <div className="ap-head">
        <h2 id="ap-step-title" className="ap-h2">
          Personal information
        </h2>
        <p className="ap-lead">
          Who is applying, and the name clients will see.
        </p>
      </div>

      <div className="ap-card">
        <dl className="ap-facts">
          <div>
            <dt>Account</dt>
            <dd>{suggested === "" ? "—" : suggested}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{model.account.email === "" ? "—" : model.account.email}</dd>
          </div>
        </dl>
      </div>

      <div className="ap-card ap-stack">
        <div className="ap-card-head">
          <h3 className="ap-h3">Your profile name</h3>
          <SavedMark state={mark} />
        </div>
        <Field
          label="Name shown to clients"
          tone="required"
          hint="Usually your full name. You can add a headline and biography later, under Profile."
          error={
            error.name ?? (missing ? "Add the name clients will see." : null)
          }
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              className="ap-input"
              type="text"
              autoComplete="name"
              maxLength={120}
              value={name}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              disabled={!model.editable}
              onChange={(event) => {
                setName(event.currentTarget.value);
                schedule();
              }}
              onBlur={now}
            />
          )}
        </Field>
        <Field
          label="Years in practice"
          tone="optional"
          error={error.years ?? null}
          className="ap-narrow"
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              className="ap-input"
              type="text"
              inputMode="numeric"
              maxLength={2}
              placeholder="0"
              value={years}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              disabled={!model.editable}
              onChange={(event) => {
                setYears(event.currentTarget.value.replace(/\D/g, ""));
                schedule();
              }}
              onBlur={now}
            />
          )}
        </Field>
      </div>
    </section>
  );
}
