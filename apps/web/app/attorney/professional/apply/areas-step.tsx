"use client";

// Step 3 of the application: practice areas (DEV-001, the application
// redesign).
//
// One searchable set of the areas Rosuno offers, as pills that toggle at
// once. A chosen area opens its specializations right below, as pills too,
// and, only when configuration genuinely asks for something under it (a
// statement, questions, acknowledgments or documents), a short block for
// exactly that. A choice applies to every state the applicant is admitted
// in and Rosuno is open in; the screen says so once. Everything responds
// immediately and saves in the background: the queue keeps one area's
// changes in order, and the screen shows what the applicant chose until the
// server has confirmed it.

import { useEffect, useMemo, useRef, useState } from "react";

import {
  chooseArea,
  dropArea,
  removeAreaDocument,
  saveDraft,
  uploadAreaDocument,
} from "./actions.ts";
import { DocumentDrop } from "./document-drop.tsx";
import { useApply } from "./context.ts";
import { useCommit } from "./hooks.ts";
import type { ApplyDraft } from "./model.ts";
import type { AreasSlice } from "./read.ts";
import { answerOf } from "./result.ts";
import { CheckMark, Field } from "./ui.tsx";

const group = "areas";

function DraftRequirements({
  draft,
  label,
  named,
}: {
  readonly draft: ApplyDraft;
  readonly label: string | null;
  readonly named: boolean;
}) {
  const { save, modelRef, showErrors } = useApply();
  const requirements = draft.requirements;
  const [statement, setStatement] = useState(draft.statement);
  const [answers, setAnswers] = useState<Record<string, string>>({
    ...draft.answers,
  });
  const [acks, setAcks] = useState<readonly string[]>(draft.acknowledgedKeys);
  const [error, setError] = useState<string | null>(null);
  const values = useRef({ statement, answers, acks });
  values.current = { statement, answers, acks };

  const commit = () => {
    void save({
      key: `draft-${draft.id}`,
      group,
      run: () => {
        const latest = modelRef.current.areas?.drafts.find(
          (d) => d.id === draft.id,
        );
        return saveDraft({
          requestIds: [draft.id],
          statement: values.current.statement,
          answers: values.current.answers,
          acknowledgedKeys: values.current.acks,
          subcategoryIds: latest?.subcategoryIds ?? draft.subcategoryIds,
        });
      },
      apply: (slice) => (m) => ({ ...m, areas: slice.areas }),
    }).then((result) => {
      if (result.ok) {
        setError(null);
      } else if (
        result.kind === "invalid" ||
        result.message !== "Replaced by a newer change."
      ) {
        setError(result.message);
      }
    });
  };
  const { schedule, now } = useCommit(commit, 900);

  if (requirements === null) {
    return null;
  }
  const missing = (gap: string) => showErrors && draft.gaps.includes(gap);

  return (
    <div className="ap-req">
      {named && label !== null ? <b className="ap-req-for">{label}</b> : null}
      {requirements.statementRequired ? (
        <Field
          label="Statement"
          tone="required"
          hint="A few sentences about your practice in this area."
          error={missing("your statement") ? "Add your statement." : null}
        >
          {({ id, describedBy, invalid }) => (
            <textarea
              id={id}
              className="ap-input ap-textarea"
              rows={4}
              maxLength={8000}
              value={statement}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => {
                setStatement(event.currentTarget.value);
                schedule();
              }}
              onBlur={now}
            />
          )}
        </Field>
      ) : null}
      {requirements.questions.map((question) => (
        <Field
          key={question.key}
          label={question.label}
          tone={question.required ? "required" : "optional"}
          hint={question.help ?? undefined}
          error={missing(question.label) ? `Answer “${question.label}”.` : null}
        >
          {({ id, describedBy, invalid }) => (
            <textarea
              id={id}
              className="ap-input ap-textarea"
              rows={3}
              maxLength={question.maxLength}
              value={answers[question.key] ?? ""}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => {
                setAnswers({
                  ...answers,
                  [question.key]: event.currentTarget.value,
                });
                schedule();
              }}
              onBlur={now}
            />
          )}
        </Field>
      ))}
      {requirements.acknowledgments.length > 0 ? (
        <div className="ap-acks">
          {requirements.acknowledgments.map((ack) => (
            <label key={ack.key} className="ap-check">
              <input
                type="checkbox"
                checked={acks.includes(ack.key)}
                onChange={(event) => {
                  const next = event.currentTarget.checked
                    ? [...acks, ack.key]
                    : acks.filter((key) => key !== ack.key);
                  setAcks(next);
                  values.current = { ...values.current, acks: next };
                  commit();
                }}
              />
              <span>{ack.text}</span>
            </label>
          ))}
          {missing("an acknowledgment") ? (
            <p className="ap-error" role="alert">
              Confirm the statement above to continue.
            </p>
          ) : null}
        </div>
      ) : null}
      {requirements.documentsMax > 0 ? (
        <div className="ap-docs">
          <p className="ap-label">
            <span>Supporting documents</span>
            <span
              className={`ap-tag${requirements.documentsRequired ? " is-req" : ""}`}
            >
              {requirements.documentsRequired ? "Required" : "Optional"}
            </span>
          </p>
          {draft.documents.map((document, index) => (
            <DocumentDrop
              key={document.resourceId}
              title={`Document ${index + 1}`}
              saved={document}
              onUpload={async () => null}
              disabled
              onRemove={async () => {
                const result = await save({
                  key: `doc-${document.resourceId}`,
                  group,
                  run: () =>
                    removeAreaDocument({
                      requestId: draft.id,
                      resourceId: document.resourceId,
                    }),
                  apply: (slice) => (m) => ({ ...m, areas: slice.areas }),
                });
                return result.ok ? null : result.message;
              }}
            />
          ))}
          {draft.canUpload ? (
            <DocumentDrop
              title={
                draft.documents.length === 0
                  ? "Add a document"
                  : "Add another document"
              }
              saved={null}
              invalid={missing("a supporting document")}
              onUpload={async (file) => {
                const form = new FormData();
                form.set("request", draft.id);
                form.set("document", file);
                const result = await save({
                  key: `doc-new-${draft.id}`,
                  group,
                  run: () => uploadAreaDocument(form),
                  apply: (slice) => (m) => ({ ...m, areas: slice.areas }),
                });
                return result.ok ? null : result.message;
              }}
            />
          ) : null}
        </div>
      ) : null}
      {error !== null ? (
        <p className="ap-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function AreaPanel({
  areaId,
  name,
  ticked,
  onToggleSub,
  onRemove,
}: {
  readonly areaId: string;
  readonly name: string;
  readonly ticked: readonly string[];
  readonly onToggleSub: (sub: string) => void;
  readonly onRemove: () => void;
}) {
  const { model } = useApply();
  const areas = model.areas;
  if (areas === null) {
    return null;
  }
  const subs = areas.subcategories.filter((s) => s.practiceAreaId === areaId);
  const drafts = areas.drafts.filter((d) => d.practiceAreaId === areaId);
  const held = areas.held.some((h) => h.practiceAreaId === areaId);
  const asking = drafts.filter((d) => d.requirements !== null);
  return (
    <li className="ap-panel">
      <div className="ap-panel-head">
        <b>{name}</b>
        {held ? (
          <span className="ap-tag">Sent for review</span>
        ) : (
          <button type="button" className="ap-link is-quiet" onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
      {subs.length > 0 && !held ? (
        <div role="group" aria-label={`${name} specializations`}>
          <p className="ap-label">
            <span>Specializations</span>
            <span className="ap-tag">Optional</span>
          </p>
          <div className="ap-pills">
            {subs.map((sub) => {
              const on = ticked.includes(sub.id);
              return (
                <button
                  key={sub.id}
                  type="button"
                  className={`ap-pill${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => onToggleSub(sub.id)}
                >
                  {on ? <CheckMark size={12} /> : null}
                  {sub.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {held
        ? null
        : asking.map((draft) => (
            <DraftRequirements
              key={draft.id}
              draft={draft}
              named={asking.length > 1}
              label={
                areas.jurisdictions.find((j) => j.id === draft.jurisdictionId)
                  ?.name ?? null
              }
            />
          ))}
    </li>
  );
}

export function AreasStep() {
  const { model, save, modelRef, queue, go, showErrors } = useApply();
  const areas = model.areas;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  // What the applicant chose, shown until the server confirms it.
  const [chosenNow, setChosenNow] = useState<Record<string, boolean>>({});
  const [subsNow, setSubsNow] = useState<Record<string, readonly string[]>>({});

  // Once everything is saved, the server's own answer is what is shown.
  useEffect(() => {
    if (queue.state !== "saving") {
      setChosenNow({});
      setSubsNow({});
    }
  }, [queue.state, areas]);

  const open = useMemo(
    () => (areas?.jurisdictions ?? []).filter((j) => j.status === "open"),
    [areas],
  );
  const closed = (areas?.jurisdictions ?? []).filter(
    (j) => j.status !== "open",
  );

  const serverChosen = useMemo(
    () =>
      new Set([
        ...(areas?.drafts ?? []).map((d) => d.practiceAreaId),
        ...(areas?.held ?? []).map((h) => h.practiceAreaId),
      ]),
    [areas],
  );
  const isChosen = (area: string) =>
    area in chosenNow ? chosenNow[area] : serverChosen.has(area);
  const isHeld = (area: string) =>
    (areas?.held ?? []).some((h) => h.practiceAreaId === area);

  const labelOf = useMemo(() => {
    const map = new Map((areas?.options ?? []).map((o) => [o.value, o.label]));
    return (id: string) => map.get(id) ?? "Practice area";
  }, [areas]);

  if (areas === null) {
    return (
      <section className="ap-step" aria-labelledby="ap-step-title">
        <div className="ap-head">
          <h2 id="ap-step-title" className="ap-h2">
            Practice areas
          </h2>
        </div>
        <div className="ap-card">
          <p className="ap-sub">
            Your practice areas can&apos;t be shown right now. Refresh the page
            to try again.
          </p>
        </div>
      </section>
    );
  }

  const toggleArea = (area: string) => {
    if (!model.editable || isHeld(area)) {
      return;
    }
    const turnOn = !isChosen(area);
    setChosenNow((now) => ({ ...now, [area]: turnOn }));
    void save({
      key: `area-${area}`,
      group,
      run: async () => {
        const latest = modelRef.current.areas;
        const have = (latest?.drafts ?? []).filter(
          (d) => d.practiceAreaId === area,
        );
        if (turnOn) {
          const missing = open.filter(
            (j) => !have.some((d) => d.jurisdictionId === j.id),
          );
          return missing.length === 0
            ? { ok: true as const, slice: { areas: latest } }
            : chooseArea({
                practiceAreaId: area,
                jurisdictionIds: missing.map((j) => j.id),
              });
        }
        return have.length === 0
          ? { ok: true as const, slice: { areas: latest } }
          : dropArea({ requestIds: have.map((d) => d.id) });
      },
      apply: (slice) => (m) => ({ ...m, areas: slice.areas }),
    });
  };

  const toggleSub = (area: string, sub: string) => {
    const current =
      subsNow[area] ??
      areas.drafts.find((d) => d.practiceAreaId === area)?.subcategoryIds ??
      [];
    const next = current.includes(sub)
      ? current.filter((id) => id !== sub)
      : [...current, sub];
    setSubsNow((now) => ({ ...now, [area]: next }));
    void save({
      key: `subs-${area}`,
      group,
      run: async () => {
        const mine = (modelRef.current.areas?.drafts ?? []).filter(
          (d) => d.practiceAreaId === area,
        );
        let last: ReturnType<typeof answerOf<AreasSlice>> = {
          ok: true,
          slice: { areas: modelRef.current.areas },
        };
        for (const draft of mine) {
          last = answerOf<AreasSlice>(
            await saveDraft({
              requestIds: [draft.id],
              statement: draft.statement,
              answers: draft.answers,
              acknowledgedKeys: draft.acknowledgedKeys,
              subcategoryIds: next,
            }),
          );
          if (!last.ok) {
            return last;
          }
        }
        return last;
      },
      apply: (slice) => (m) => ({ ...m, areas: slice.areas }),
    });
  };

  const needle = query.trim().toLowerCase();
  const shown = areas.options.filter(
    (option) => needle === "" || option.label.toLowerCase().includes(needle),
  );
  const chosenIds = areas.options
    .map((o) => o.value)
    .filter((id) => isChosen(id));

  const noStates = open.length === 0;
  const none = chosenIds.length === 0;

  return (
    <section className="ap-step" aria-labelledby="ap-step-title">
      <div className="ap-head">
        <h2 id="ap-step-title" className="ap-h2">
          Practice areas
        </h2>
        <p className="ap-lead">
          Choose the areas of law you offer consultations in.
        </p>
      </div>

      {noStates ? (
        <div className="ap-card ap-stack">
          <p className="ap-sub">
            {model.licences.length === 0
              ? "Add a bar admission first. Practice areas apply to the states where you're licensed."
              : "Rosuno isn't open in the states where you're licensed yet, so practice areas can't be chosen for now."}
          </p>
          {model.licences.length === 0 ? (
            <div>
              <button
                type="button"
                className="ap-btn is-secondary"
                onClick={() => go("credentials")}
              >
                Add a bar admission
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="ap-card ap-stack">
            <div className="ap-card-head">
              <h3 className="ap-h3">
                Areas of law
                {chosenIds.length > 0 ? (
                  <span className="ap-count">{chosenIds.length}</span>
                ) : null}
              </h3>
              <span className="ap-tag is-req">At least one</span>
            </div>
            <input
              className="ap-input ap-search"
              type="search"
              value={query}
              placeholder="Search practice areas"
              aria-label="Search practice areas"
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <div
              className={`ap-pills ap-areas${expanded || needle !== "" ? " is-open" : ""}`}
              role="group"
              aria-label="Practice areas"
            >
              {shown.map((option) => {
                const on = isChosen(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={`ap-pill${on ? " is-on" : ""}`}
                    aria-pressed={on}
                    disabled={!model.editable || isHeld(option.value)}
                    onClick={() => toggleArea(option.value)}
                  >
                    {on ? <CheckMark size={12} /> : null}
                    {option.label}
                  </button>
                );
              })}
              {shown.length === 0 ? (
                <p className="ap-sub">No practice areas match “{query}”.</p>
              ) : null}
            </div>
            {needle === "" && shown.length > 12 ? (
              <button
                type="button"
                className="ap-link ap-more-areas"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Show fewer" : `Show all ${shown.length}`}
              </button>
            ) : null}
            {showErrors && none ? (
              <p className="ap-error" role="alert" data-ap-missing="">
                Choose at least one practice area.
              </p>
            ) : null}
            <p className="ap-sub">
              {open.length > 1
                ? `Applies to ${open.map((j) => j.name).join(", ")}. Rosuno reviews each state separately.`
                : `Applies to ${open[0]?.name ?? "your state"}.`}
              {closed.map((j) => (
                <span key={j.id} className="ap-note">
                  {" "}
                  {j.name} isn&apos;t open on Rosuno{" "}
                  {j.status === "waitlist" ? "yet" : "right now"}, so choices
                  there are on hold.
                </span>
              ))}
            </p>
          </div>

          {chosenIds.length > 0 ? (
            <ul className="ap-panels">
              {chosenIds.map((area) => (
                <AreaPanel
                  key={area}
                  areaId={area}
                  name={labelOf(area)}
                  ticked={
                    subsNow[area] ??
                    areas.drafts.find((d) => d.practiceAreaId === area)
                      ?.subcategoryIds ??
                    []
                  }
                  onToggleSub={(sub) => toggleSub(area, sub)}
                  onRemove={() => toggleArea(area)}
                />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
