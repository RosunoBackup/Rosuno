// What the application still lacks (DEV-001, the application redesign).
//
// Pure: reads the saved application model and answers, per step, whether it
// is finished and, for the whole application, the exact items still missing
// before it can be sent. A reading aid for the applicant only: the database
// checks every submission again (attorney_submit_application checks the
// stage, every application draft and the identity items), and review staff
// decide everything else. Optional information never blocks anything.
//
// The identity rule mirrors the database's own: an item exists for the
// jurisdiction, a date of birth where one is asked, the front of the
// document, and the back where the chosen type needs one. A draft item is
// not a missing item: it becomes "submitted" when the application is sent.

import type { IdentityEntry } from "../../../../src/application/attorney-identity.ts";
import type { ApplyModel } from "./model.ts";

export const APPLY_STEPS = Object.freeze([
  "personal",
  "credentials",
  "practice-areas",
  "submit",
] as const);
export type ApplyStep = (typeof APPLY_STEPS)[number];

export const STEP_TITLES: Readonly<Record<ApplyStep, string>> = Object.freeze({
  personal: "Personal information",
  [APPLY_STEPS[1]]: "Professional credentials",
  "practice-areas": "Practice areas",
  submit: "Verify and submit",
});

export type Blocker = {
  readonly key: string;
  readonly step: ApplyStep;
  readonly text: string;
};

export function identityComplete(entry: IdentityEntry): boolean {
  const item = entry.item;
  if (item === null) {
    return false;
  }
  const type = entry.idTypes.find((t) => t.code === item.idType);
  if (type === undefined) {
    return false;
  }
  if (entry.dateOfBirthRequired && item.dateOfBirth === null) {
    return false;
  }
  const sides = new Set(item.documents.map((d) => d.side));
  return sides.has("front") && (!type.backRequired || sides.has("back"));
}

// What identity item still lacks, in one short phrase.
export function identityGap(entry: IdentityEntry): string | null {
  const item = entry.item;
  if (identityComplete(entry)) {
    return null;
  }
  if (item === null) {
    return "Choose a document type";
  }
  if (entry.dateOfBirthRequired && item.dateOfBirth === null) {
    return "Add your date of birth";
  }
  const sides = new Set(item.documents.map((d) => d.side));
  const type = entry.idTypes.find((t) => t.code === item.idType);
  if (!sides.has("front")) {
    return "Add the front of your document";
  }
  return type?.backRequired === true && !sides.has("back")
    ? "Add the back of your document"
    : null;
}

export function blockersOf(model: ApplyModel): readonly Blocker[] {
  const out: Blocker[] = [];
  if (model.details.displayName.trim() === "") {
    out.push({
      key: "name",
      step: "personal",
      text: "Add the name clients will see",
    });
  }
  if (model.licences.length === 0) {
    out.push({
      key: "licence",
      step: "credentials",
      text: "Add at least one bar admission",
    });
  }
  for (const licence of model.licences) {
    if (licence.flagged) {
      out.push({
        key: `flag-${licence.id}`,
        step: "credentials",
        text: `Correct your ${licence.jurisdiction} admission`,
      });
    }
  }
  const areas = model.areas;
  const chosen =
    areas === null
      ? 0
      : new Set([
          ...areas.drafts.map((d) => d.practiceAreaId),
          ...areas.held.map((h) => h.practiceAreaId),
        ]).size;
  if (areas !== null && chosen === 0) {
    out.push({
      key: "areas",
      step: "practice-areas",
      text: "Choose at least one practice area",
    });
  }
  if (areas !== null) {
    for (const draft of areas.drafts) {
      const closed = areas.jurisdictions.find(
        (j) => j.id === draft.jurisdictionId && j.status !== "open",
      );
      if (closed !== undefined) {
        out.push({
          key: `closed-${draft.id}`,
          step: "practice-areas",
          text: `${closed.name} isn't open yet: remove its practice areas`,
        });
      } else if (draft.gaps.length > 0) {
        const name =
          areas.options.find((o) => o.value === draft.practiceAreaId)?.label ??
          "A practice area";
        out.push({
          key: `draft-${draft.id}`,
          step: "practice-areas",
          text: `${name}: add ${draft.gaps.join(", ")}`,
        });
      }
    }
  }
  for (const entry of model.identity) {
    const gap = identityGap(entry);
    if (gap !== null) {
      out.push({
        key: `identity-${entry.jurisdictionId}`,
        step: "submit",
        text: `${entry.jurisdictionName} identity: ${gap.charAt(0).toLowerCase()}${gap.slice(1)}`,
      });
    }
  }
  return out;
}

export type StepState = "done" | "todo" | "attention";

// A step is done when it has nothing missing; identity belongs to the last
// step, which is done only when the application is ready to send.
export function stepStatesOf(
  model: ApplyModel,
): Readonly<Record<ApplyStep, StepState>> {
  const blockers = blockersOf(model);
  const has = (step: ApplyStep) => blockers.some((b) => b.step === step);
  const flagged = model.licences.some((l) => l.flagged);
  return Object.freeze({
    personal: has("personal") ? "todo" : "done",
    credentials: flagged ? "attention" : has("credentials") ? "todo" : "done",
    "practice-areas": has("practice-areas")
      ? "todo"
      : model.areas === null
        ? "todo"
        : "done",
    submit: blockers.length === 0 ? "done" : "todo",
  });
}
