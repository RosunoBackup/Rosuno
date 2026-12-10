"use client";

// Step 2 of the application: professional credentials (DEV-001, the
// application redesign).
//
// Bar admissions: one card per state, added with the state, the bar number
// and (optionally) the admission date; an existing admission is edited in
// place and saves as it is edited. Insurance is optional and starts from the
// one thing that matters, the insurer: the policy is saved as soon as it is
// named, covers every state the applicant is admitted in unless they narrow
// it, and keeps its limits and dates (and any currency other than US
// dollars, which is the default) behind "Coverage details".

import { useRef, useState } from "react";

import { saveAdmission, savePolicy } from "./actions.ts";
import { useApply } from "./context.ts";
import { useCommit } from "./hooks.ts";
import type { ApplyAdmission, ApplyModel, ApplyPolicy } from "./model.ts";
import { CheckMark, Field, SavedMark } from "./ui.tsx";

const dateText = (iso: string): string => {
  if (iso === "") {
    return "";
  }
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
};

type Mark = "idle" | "saving" | "saved" | "error";

// ---------------------------------------------------------------------------
// Bar admissions
// ---------------------------------------------------------------------------

function TypeSelect({
  id,
  value,
  onChange,
  options,
  describedBy,
}: {
  readonly id: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly string[];
  readonly describedBy: string | undefined;
}) {
  const known = options.includes(value) || value === "";
  return (
    <select
      id={id}
      className="ap-input ap-select"
      value={value}
      aria-describedby={describedBy}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      <option value="">Not specified</option>
      {known ? null : <option value={value}>{value}</option>}
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}

function AdmissionCard({ admission }: { readonly admission: ApplyAdmission }) {
  const { model, save } = useApply();
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState(admission.number);
  const [admitted, setAdmitted] = useState(admission.admitted);
  const [expires, setExpires] = useState(admission.expires);
  const [type, setType] = useState(admission.type);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mark, setMark] = useState<Mark>("idle");
  const values = useRef({ number, admitted, expires, type });
  values.current = { number, admitted, expires, type };

  const commit = () => {
    const now = values.current;
    if (now.number.trim() === "") {
      setErrors({ license_number: "Enter the bar number." });
      return;
    }
    setMark("saving");
    void save({
      key: `admission-${admission.id}`,
      group: "credentials",
      run: () =>
        saveAdmission({
          id: admission.id,
          jurisdictionId: admission.jurisdictionId,
          number: now.number.trim(),
          type: now.type,
          admitted: now.admitted,
          expires: now.expires,
        }),
      apply: (slice) => (m) => ({
        ...m,
        ...slice.claims,
        identity: slice.identity,
        areas: slice.areas,
      }),
    }).then((result) => {
      if (result.ok) {
        setMark("saved");
        setErrors({});
      } else if (result.kind === "invalid") {
        setMark("error");
        setErrors({ ...result.fieldErrors });
      } else if (result.message !== "Replaced by a newer change.") {
        setMark("error");
      }
    });
  };
  const { schedule, now } = useCommit(commit);

  const types = model.choices.licenseTypes;
  const locked = !admission.editable || !model.editable;

  return (
    <li className={`ap-item${admission.flagged ? " is-flagged" : ""}`}>
      <div className="ap-item-row">
        <span className="ap-item-mark" aria-hidden="true">
          <CheckMark size={13} />
        </span>
        <div className="ap-item-main">
          <b>{admission.jurisdiction}</b>
          <span>
            Bar no. {admission.number}
            {admission.admitted !== ""
              ? ` · Admitted ${dateText(admission.admitted)}`
              : ""}
            {admission.type !== "" ? ` · ${admission.type}` : ""}
          </span>
          {admission.waitlist ? (
            <span className="ap-note">
              Rosuno isn&apos;t open in {admission.jurisdiction} yet.
            </span>
          ) : null}
          {admission.flagged ? (
            <span className="ap-note is-warn">
              Rosuno asked you to check this admission.
            </span>
          ) : null}
        </div>
        {locked ? null : (
          <button
            type="button"
            className="ap-link"
            aria-expanded={open}
            onClick={() => {
              if (open) {
                now();
              }
              setOpen(!open);
            }}
          >
            {open ? "Done" : "Edit"}
          </button>
        )}
      </div>
      {open ? (
        <div className="ap-item-edit">
          <div className="ap-grid2">
            <Field
              label="Bar number"
              tone="required"
              error={errors.license_number ?? null}
            >
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  className="ap-input"
                  type="text"
                  value={number}
                  maxLength={64}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  onChange={(event) => {
                    setNumber(event.currentTarget.value);
                    schedule();
                  }}
                  onBlur={now}
                />
              )}
            </Field>
            <Field
              label="Admission date"
              tone="optional"
              error={errors.effective_from ?? null}
            >
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  className="ap-input"
                  type="date"
                  value={admitted}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  onChange={(event) => {
                    setAdmitted(event.currentTarget.value);
                    schedule();
                  }}
                  onBlur={now}
                />
              )}
            </Field>
            {types.length > 0 ? (
              <Field label="License type" tone="optional">
                {({ id, describedBy }) => (
                  <TypeSelect
                    id={id}
                    describedBy={describedBy}
                    value={type}
                    options={types}
                    onChange={(value) => {
                      setType(value);
                      schedule();
                    }}
                  />
                )}
              </Field>
            ) : null}
            <Field
              label="Expiration date"
              tone="optional"
              error={errors.effective_until ?? null}
            >
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  className="ap-input"
                  type="date"
                  value={expires}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  onChange={(event) => {
                    setExpires(event.currentTarget.value);
                    schedule();
                  }}
                  onBlur={now}
                />
              )}
            </Field>
          </div>
          <SavedMark state={mark} />
        </div>
      ) : null}
    </li>
  );
}

function AdmissionForm({ first }: { readonly first: boolean }) {
  const { model, save, patch, showErrors } = useApply();
  const used = new Set(model.licences.map((l) => l.jurisdictionId));
  const options = model.jurisdictions.filter((j) => !used.has(j.value));
  const [jurisdiction, setJurisdiction] = useState("");
  const [number, setNumber] = useState("");
  const [admitted, setAdmitted] = useState("");
  const [type, setType] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  const add = () => {
    setTried(true);
    const problems: Record<string, string> = {};
    if (jurisdiction === "") {
      problems.jurisdiction_id = "Choose the state.";
    }
    if (number.trim() === "") {
      problems.license_number = "Enter the bar number.";
    }
    setErrors(problems);
    if (Object.keys(problems).length > 0) {
      return;
    }
    setBusy(true);
    void save({
      key: `admission-new-${jurisdiction}`,
      group: "credentials",
      run: () =>
        saveAdmission({
          id: null,
          jurisdictionId: jurisdiction,
          number: number.trim(),
          type,
          admitted,
          expires: "",
        }),
      apply: (slice) => (m) => ({
        ...m,
        ...slice.claims,
        identity: slice.identity,
        areas: slice.areas,
      }),
    }).then((result) => {
      setBusy(false);
      if (result.ok) {
        setJurisdiction("");
        setNumber("");
        setAdmitted("");
        setType("");
        setErrors({});
        setTried(false);
      } else if (result.kind === "invalid") {
        setErrors({ ...result.fieldErrors });
      } else {
        setErrors({ form: result.message });
      }
    });
    void patch;
  };

  const attention = first && showErrors && model.licences.length === 0;

  return (
    <div className={`ap-add${attention ? " is-attention" : ""}`}>
      <div className="ap-grid2">
        <Field
          label="State"
          tone="required"
          error={
            errors.jurisdiction_id ??
            (attention && !tried ? "Add at least one bar admission." : null)
          }
        >
          {({ id, describedBy, invalid }) => (
            <select
              id={id}
              className="ap-input ap-select"
              value={jurisdiction}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => setJurisdiction(event.currentTarget.value)}
            >
              <option value="">Choose a state</option>
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Bar number"
          tone="required"
          error={errors.license_number ?? null}
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              className="ap-input"
              type="text"
              maxLength={64}
              value={number}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => setNumber(event.currentTarget.value)}
            />
          )}
        </Field>
        <Field
          label="Admission date"
          tone="optional"
          error={errors.effective_from ?? null}
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              className="ap-input"
              type="date"
              value={admitted}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => setAdmitted(event.currentTarget.value)}
            />
          )}
        </Field>
        {model.choices.licenseTypes.length > 0 ? (
          <Field label="License type" tone="optional">
            {({ id, describedBy }) => (
              <TypeSelect
                id={id}
                describedBy={describedBy}
                value={type}
                options={model.choices.licenseTypes}
                onChange={setType}
              />
            )}
          </Field>
        ) : null}
      </div>
      {errors.form ? (
        <p className="ap-error" role="alert">
          {errors.form}
        </p>
      ) : null}
      <div className="ap-add-actions">
        <button
          type="button"
          className="ap-btn is-secondary"
          disabled={busy || !model.editable}
          onClick={add}
        >
          {busy ? "Adding…" : "Add admission"}
        </button>
      </div>
    </div>
  );
}

function AdmissionsBlock() {
  const { model } = useApply();
  const [adding, setAdding] = useState(false);
  const none = model.licences.length === 0;
  const remaining = model.jurisdictions.some(
    (j) => !model.licences.some((l) => l.jurisdictionId === j.value),
  );
  return (
    <div className="ap-card ap-stack">
      <div className="ap-card-head">
        <h3 className="ap-h3">Bar admissions</h3>
        <span className="ap-tag is-req">Required</span>
      </div>
      <p className="ap-sub">
        Every state where you&apos;re licensed to practice law.
      </p>
      {none ? null : (
        <ul className="ap-items">
          {model.licences.map((admission) => (
            <AdmissionCard key={admission.id} admission={admission} />
          ))}
        </ul>
      )}
      {none || adding ? (
        <AdmissionForm first={none} />
      ) : remaining ? (
        <button
          type="button"
          className="ap-add-link"
          onClick={() => setAdding(true)}
        >
          + Add another state
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Professional liability insurance
// ---------------------------------------------------------------------------

type Slot = {
  readonly id: string;
  readonly ids: readonly string[];
  readonly jurisdictionIds: readonly string[];
};

const amountOf = (value: string) => value.replace(/[^\d.]/g, "");

function PolicyCard({
  slot,
  policy,
  onCreated,
}: {
  readonly slot: Slot;
  readonly policy: ApplyPolicy | null;
  readonly onCreated: (
    ids: readonly string[],
    states: readonly string[],
  ) => void;
}) {
  const { model, save, modelRef } = useApply();
  const [carrier, setCarrier] = useState(policy?.carrier ?? "");
  const [number, setNumber] = useState(policy?.policy ?? "");
  const [coverage, setCoverage] = useState(policy?.coverageType ?? "");
  const [perClaim, setPerClaim] = useState(policy?.perClaim ?? "");
  const [total, setTotal] = useState(policy?.total ?? "");
  const [from, setFrom] = useState(policy?.from ?? "");
  const [until, setUntil] = useState(policy?.until ?? "");
  // Until the applicant narrows it, a new policy covers every state they
  // are admitted in (the usual case), including ones added later.
  const [narrowed, setCovers] = useState<readonly string[] | null>(
    slot.jurisdictionIds.length > 0 ? slot.jurisdictionIds : null,
  );
  const covers = narrowed ?? model.licences.map((l) => l.jurisdictionId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mark, setMark] = useState<Mark>("idle");
  const ids = useRef<readonly string[]>(slot.ids);
  const states = useRef<readonly string[]>(slot.jurisdictionIds);
  const values = useRef({
    carrier,
    number,
    coverage,
    perClaim,
    total,
    from,
    until,
    covers,
  });
  values.current = {
    carrier,
    number,
    coverage,
    perClaim,
    total,
    from,
    until,
    covers,
  };
  const creating = useRef(false);

  const currency = policy?.currency || "USD";

  const known = () => new Set(modelRef.current.policies.flatMap((p) => p.ids));

  const commit = () => {
    const now = values.current;
    if (now.carrier.trim() === "") {
      return;
    }
    if (ids.current.length === 0 && creating.current) {
      return;
    }
    const adding = ids.current.length === 0;
    if (adding) {
      creating.current = true;
    }
    const before = known();
    setMark("saving");
    void save({
      key: `policy-${slot.id}`,
      group: "credentials",
      run: () =>
        savePolicy({
          ids: ids.current,
          jurisdictionIds: adding ? now.covers : states.current,
          carrier: now.carrier.trim(),
          policy: now.number.trim(),
          coverageType: now.coverage,
          perClaim: amountOf(now.perClaim),
          total: amountOf(now.total),
          currency:
            amountOf(now.perClaim) !== "" || amountOf(now.total) !== ""
              ? currency
              : (policy?.currency ?? ""),
          from: now.from,
          until: now.until,
        }),
      apply: (slice) => (m) => ({ ...m, ...slice }),
    }).then((result) => {
      creating.current = false;
      if (result.ok) {
        setMark("saved");
        setErrors({});
        if (adding) {
          const created = result.slice.policies
            .flatMap((p) =>
              p.ids.map((id, i) => [id, p.jurisdictionIds[i]] as const),
            )
            .filter(([id]) => !before.has(id));
          ids.current = created.map(([id]) => id);
          states.current = created.map(([, state]) => state);
          onCreated(ids.current, states.current);
        }
      } else if (result.kind === "invalid") {
        setMark("error");
        setErrors({ ...result.fieldErrors });
      } else if (result.message !== "Replaced by a newer change.") {
        setMark("error");
      }
    });
  };
  const { schedule, now } = useCommit(commit, 900);

  const types = model.choices.coverageTypes;
  const locked = !model.editable || (policy !== null && !policy.editable);
  const uncovered = model.licences.filter(
    (l) => !states.current.includes(l.jurisdictionId),
  );
  const created = ids.current.length > 0;

  const coverMore = (jurisdictionId: string) => {
    setMark("saving");
    void save({
      key: `policy-cover-${slot.id}-${jurisdictionId}`,
      group: "credentials",
      run: () =>
        savePolicy({
          ids: [],
          jurisdictionIds: [jurisdictionId],
          carrier: values.current.carrier.trim(),
          policy: values.current.number.trim(),
          coverageType: values.current.coverage,
          perClaim: amountOf(values.current.perClaim),
          total: amountOf(values.current.total),
          currency:
            amountOf(values.current.perClaim) !== "" ||
            amountOf(values.current.total) !== ""
              ? currency
              : (policy?.currency ?? ""),
          from: values.current.from,
          until: values.current.until,
        }),
      apply: (slice) => (m) => ({ ...m, ...slice }),
    }).then((result) => {
      if (result.ok) {
        setMark("saved");
        const mine = result.slice.policies.find(
          (p) =>
            p.carrier === values.current.carrier.trim() &&
            p.jurisdictionIds.includes(jurisdictionId),
        );
        if (mine !== undefined) {
          ids.current = mine.ids;
          states.current = mine.jurisdictionIds;
          onCreated(mine.ids, mine.jurisdictionIds);
        }
      } else {
        setMark("error");
      }
    });
  };

  return (
    <div className="ap-policy">
      <div className="ap-grid2">
        <Field
          label="Insurance carrier"
          hint={created ? undefined : "Saved as soon as you add it."}
          error={errors.carrier_name ?? null}
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              className="ap-input"
              type="text"
              autoComplete="organization"
              maxLength={120}
              value={carrier}
              disabled={locked}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => {
                setCarrier(event.currentTarget.value);
                schedule();
              }}
              onBlur={now}
            />
          )}
        </Field>
        <Field
          label="Policy number"
          tone="optional"
          error={errors.policy_reference ?? null}
        >
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              className="ap-input"
              type="text"
              maxLength={80}
              value={number}
              disabled={locked}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => {
                setNumber(event.currentTarget.value);
                schedule();
              }}
              onBlur={now}
            />
          )}
        </Field>
      </div>
      {model.licences.length > 1 && !created ? (
        <fieldset className="ap-chips">
          <legend className="ap-label">
            <span>Covers</span>
          </legend>
          <div className="ap-chip-row">
            {model.licences.map((l) => {
              const on = covers.includes(l.jurisdictionId);
              return (
                <button
                  key={l.jurisdictionId}
                  type="button"
                  className={`ap-chip${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => {
                    const next = on
                      ? covers.filter((x) => x !== l.jurisdictionId)
                      : [...covers, l.jurisdictionId];
                    if (next.length > 0) {
                      setCovers(next);
                    }
                  }}
                >
                  {on ? <CheckMark size={12} /> : null}
                  {l.jurisdiction}
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : created && model.licences.length > 1 ? (
        <p className="ap-sub">
          Covers{" "}
          {model.licences
            .filter((l) => states.current.includes(l.jurisdictionId))
            .map((l) => l.jurisdiction)
            .join(", ")}
          .
          {uncovered.map((l) => (
            <button
              key={l.jurisdictionId}
              type="button"
              className="ap-link"
              disabled={locked}
              onClick={() => coverMore(l.jurisdictionId)}
            >
              {" "}
              Also cover {l.jurisdiction}
            </button>
          ))}
        </p>
      ) : null}
      <details className="ap-more">
        <summary>Coverage details</summary>
        <div className="ap-grid2">
          {types.length > 0 ? (
            <Field label="Type of coverage" tone="optional">
              {({ id, describedBy }) => (
                <TypeSelect
                  id={id}
                  describedBy={describedBy}
                  value={coverage}
                  options={types}
                  onChange={(value) => {
                    setCoverage(value);
                    schedule();
                  }}
                />
              )}
            </Field>
          ) : null}
          <Field
            label={`Limit per claim (${currency})`}
            tone="optional"
            error={errors.per_occurrence_limit ?? null}
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                className="ap-input"
                type="text"
                inputMode="decimal"
                placeholder="1,000,000"
                value={perClaim}
                disabled={locked}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => {
                  setPerClaim(event.currentTarget.value);
                  schedule();
                }}
                onBlur={now}
              />
            )}
          </Field>
          <Field
            label={`Aggregate limit (${currency})`}
            tone="optional"
            error={errors.aggregate_limit ?? null}
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                className="ap-input"
                type="text"
                inputMode="decimal"
                placeholder="2,000,000"
                value={total}
                disabled={locked}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => {
                  setTotal(event.currentTarget.value);
                  schedule();
                }}
                onBlur={now}
              />
            )}
          </Field>
          <Field
            label="Coverage starts"
            tone="optional"
            error={errors.coverage_from ?? null}
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                className="ap-input"
                type="date"
                value={from}
                disabled={locked}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => {
                  setFrom(event.currentTarget.value);
                  schedule();
                }}
                onBlur={now}
              />
            )}
          </Field>
          <Field
            label="Coverage ends"
            tone="optional"
            error={errors.coverage_until ?? null}
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                className="ap-input"
                type="date"
                value={until}
                disabled={locked}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => {
                  setUntil(event.currentTarget.value);
                  schedule();
                }}
                onBlur={now}
              />
            )}
          </Field>
        </div>
      </details>
      <SavedMark state={mark} />
    </div>
  );
}

function InsuranceBlock() {
  const { model } = useApply();
  const [slots, setSlots] = useState<readonly Slot[]>(() =>
    model.policies.length > 0
      ? model.policies.map((p) => ({
          id: p.ids[0] ?? p.key,
          ids: p.ids,
          jurisdictionIds: p.jurisdictionIds,
        }))
      : [{ id: "new-0", ids: [], jurisdictionIds: [] }],
  );
  const counter = useRef(1);
  const lastCreated = slots[slots.length - 1]?.ids.length ?? 0;
  const policyOf = (slot: Slot): ApplyPolicy | null =>
    slot.ids.length === 0
      ? null
      : (model.policies.find((p) =>
          p.ids.some((id) => slot.ids.includes(id)),
        ) ?? null);

  return (
    <div className="ap-card ap-stack">
      <div className="ap-card-head">
        <h3 className="ap-h3">Professional liability insurance</h3>
        <span className="ap-tag">Optional</span>
      </div>
      <p className="ap-sub">
        Malpractice coverage you carry. Add the carrier and you&apos;re done.
      </p>
      {slots.map((slot) => (
        <PolicyCard
          key={slot.id}
          slot={slot}
          policy={policyOf(slot)}
          onCreated={(ids, states) =>
            setSlots((all) =>
              all.map((s) =>
                s.id === slot.id ? { ...s, ids, jurisdictionIds: states } : s,
              ),
            )
          }
        />
      ))}
      {lastCreated > 0 && model.editable ? (
        <button
          type="button"
          className="ap-add-link"
          onClick={() =>
            setSlots((all) => [
              ...all,
              {
                id: `new-${counter.current++}`,
                ids: [],
                jurisdictionIds: [],
              },
            ])
          }
        >
          + Add another policy
        </button>
      ) : null}
    </div>
  );
}

export function CredentialsStep() {
  return (
    <section className="ap-step" aria-labelledby="ap-step-title">
      <div className="ap-head">
        <h2 id="ap-step-title" className="ap-h2">
          Professional credentials
        </h2>
        <p className="ap-lead">
          Your bar admissions, and the insurance you carry if you have it.
        </p>
      </div>
      <AdmissionsBlock />
      <InsuranceBlock />
    </section>
  );
}

export type { ApplyModel };
