"use server";

// The application's save actions (DEV-001, the application redesign).
//
// Each action takes plain values, builds the form the existing use case
// reads, runs that use case for this request's own session (which decides
// the actor, the profile, the stage and every outcome itself), and answers
// with the saved slice the screen shows next: the changed part of the
// application as the server now reads it, never the whole page. Nothing the
// caller sends chooses an identity, a profile, a stage, a verification
// status or a decision. Unlike the earlier forms, these actions never ask
// the framework to re-render the page: the screen keeps its own state, and
// a routine save is one request with one narrow read.
//
// Every action first asks the step-up gate, with the single-factor scope the
// application and account preparation use (DEC-20261201-MFA-ACTIVATION).

import { revalidatePath } from "next/cache";

import {
  openIdentityDocument,
  saveIdentityItem,
  uploadIdentityDocument,
  type IdentityActionState,
} from "../../../../src/application/attorney-identity.ts";
import {
  saveInsuranceClaim,
  saveLicenseClaim,
  saveProfileDetails,
  submitApplicationForReview,
  SUBMIT_APPLICATION_INTENT,
  type ProfessionalActionState,
} from "../../../../src/application/attorney-professional.ts";
import {
  savePracticeAreaRequest,
  startPracticeAreaRequests,
  uploadPracticeAreaDocument,
  detachPracticeAreaDocument,
  withdrawPracticeAreaRequest,
  type PracticeAreaActionState,
} from "../../../../src/application/practice-areas.ts";
import { SINGLE_FACTOR_SCOPE } from "../../../../src/application/session-assurance.ts";
import { IDENTITY_SOURCES } from "../../../../src/infrastructure/professional/identity-adapter.ts";
import { ATTORNEY_PROFESSIONAL_SOURCES } from "../../../../src/infrastructure/professional/attorney-professional-adapter.ts";
import { PRACTICE_AREA_SOURCES } from "../../../../src/infrastructure/professional/practice-area-adapter.ts";
import { stepUpRefusal } from "../../../account/gate.ts";
import type { ApplyModel } from "./model.ts";
import {
  readApplication,
  readAreas,
  readClaims,
  readIdentity,
  type AreasSlice,
  type ClaimsSlice,
  type IdentitySlice,
} from "./read.ts";
import type { Failed, Saved } from "./result.ts";

type Result<T> = Promise<Saved<T> | Failed>;

const failed = (
  kind: Failed["kind"],
  message: string,
  fieldErrors?: Record<string, string>,
): Failed =>
  Object.freeze({
    ok: false as const,
    kind,
    message,
    ...(fieldErrors === undefined ? {} : { fieldErrors }),
  });

const PLEASE_RETRY = "That couldn't be saved just now. We'll try again.";

// The one gate every action passes through: the gate's own refusal is
// returned unchanged (the client reads it with answerOf, result.ts).
async function gated<T>(run: () => Promise<T>) {
  const refusal = await stepUpRefusal("attorney", SINGLE_FACTOR_SCOPE);
  if (refusal !== null) {
    return refusal;
  }
  return run();
}

function firstErrors(
  errors: Readonly<Record<string, readonly string[]>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, messages] of Object.entries(errors)) {
    if (messages[0] !== undefined) {
      out[field] = messages[0];
    }
  }
  return out;
}

// Reads a professional action's outcome as ok or the failure to show.
function professional(
  state: ProfessionalActionState,
  notSaved: Failed = failed(
    "invalid",
    "That wasn't saved. Check what you entered and try again.",
  ),
): Failed | null {
  switch (state.status) {
    case "saved":
      return null;
    case "not-saved":
      return notSaved;
    case "invalid": {
      const errors = firstErrors(state.fieldErrors);
      return failed(
        "invalid",
        Object.values(errors)[0] ?? "Check what you entered.",
        errors,
      );
    }
    case "locked":
      return failed(
        "locked",
        "This can't be changed now. Rosuno has already started checking it.",
      );
    case "rate-limited":
      return failed(
        "busy",
        "That's a lot of changes at once. Wait a moment and try again.",
      );
    case "sign-in-required":
      return failed("signin", "Sign in again to keep saving.");
    case "step-up-required":
      return failed("signin", "Confirm it's you again to keep saving.");
    case "denied":
      return failed("denied", "This account can't change the application.");
    default:
      return failed("unavailable", PLEASE_RETRY);
  }
}

// ---------------------------------------------------------------------------
// Personal information
// ---------------------------------------------------------------------------

async function savePersonalRun(input: {
  readonly displayName: string;
  readonly years: string;
}): Result<ClaimsSlice> {
  const form = new FormData();
  form.set("display_name", input.displayName);
  form.set("years_experience", input.years);
  const problem = professional(
    await saveProfileDetails(ATTORNEY_PROFESSIONAL_SOURCES, form),
  );
  if (problem !== null) {
    return problem;
  }
  const read = await readClaims();
  return read === null
    ? failed("unavailable", PLEASE_RETRY)
    : { ok: true, slice: read.slice };
}

// ---------------------------------------------------------------------------
// Bar admissions and insurance
// ---------------------------------------------------------------------------

// What a changed admission changes on the screen: the claims themselves, the
// identity checks (by licensed jurisdiction) and the practice-area states.
export type CredentialsSlice = {
  readonly claims: ClaimsSlice;
} & IdentitySlice &
  AreasSlice;

async function saveAdmissionRun(input: {
  readonly id: string | null;
  readonly jurisdictionId: string;
  readonly number: string;
  readonly type: string;
  readonly admitted: string;
  readonly expires: string;
}): Result<CredentialsSlice> {
  const form = new FormData();
  if (input.id !== null) {
    form.set("record", input.id);
  }
  form.set("jurisdiction_id", input.jurisdictionId);
  form.set("license_number", input.number);
  form.set("license_type", input.type);
  form.set("effective_from", input.admitted);
  form.set("effective_until", input.expires);
  const problem = professional(
    await saveLicenseClaim(ATTORNEY_PROFESSIONAL_SOURCES, form),
    // The database refuses a bar number another account already holds, and
    // says only that nothing was saved.
    failed(
      "invalid",
      "This bar number couldn't be saved. Check it: a number can be registered to one account only.",
      {
        license_number:
          "Check this number: it may be registered to another account.",
      },
    ),
  );
  if (problem !== null) {
    return problem;
  }
  const [claims, identity, areas] = await Promise.all([
    readClaims(),
    readIdentity(),
    readAreas(),
  ]);
  return claims === null
    ? failed("unavailable", PLEASE_RETRY)
    : {
        ok: true,
        slice: { claims: claims.slice, ...identity, ...areas },
      };
}

async function savePolicyRun(input: {
  // The claims a revision changes (one per covered state); empty to add.
  readonly ids: readonly string[];
  // The claims' states, in the same order; for an addition, the states to
  // cover.
  readonly jurisdictionIds: readonly string[];
  readonly carrier: string;
  readonly policy: string;
  readonly coverageType: string;
  readonly perClaim: string;
  readonly total: string;
  readonly currency: string;
  readonly from: string;
  readonly until: string;
}): Result<ClaimsSlice> {
  const base = (form: FormData) => {
    form.set("carrier_name", input.carrier);
    form.set("policy_reference", input.policy);
    form.set("coverage_type", input.coverageType);
    form.set("per_occurrence_limit", input.perClaim);
    form.set("aggregate_limit", input.total);
    form.set("currency_code", input.currency);
    form.set("coverage_from", input.from);
    form.set("coverage_until", input.until);
  };
  if (input.ids.length === 0) {
    const form = new FormData();
    base(form);
    for (const id of input.jurisdictionIds) {
      form.append("jurisdiction_id", id);
    }
    const problem = professional(
      await saveInsuranceClaim(ATTORNEY_PROFESSIONAL_SOURCES, form),
    );
    if (problem !== null) {
      return problem;
    }
  } else {
    for (const [index, id] of input.ids.entries()) {
      const form = new FormData();
      base(form);
      form.set("record", id);
      form.set("jurisdiction_id", input.jurisdictionIds[index] ?? "");
      const problem = professional(
        await saveInsuranceClaim(ATTORNEY_PROFESSIONAL_SOURCES, form),
      );
      if (problem !== null) {
        return problem;
      }
    }
  }
  const read = await readClaims();
  return read === null
    ? failed("unavailable", PLEASE_RETRY)
    : { ok: true, slice: read.slice };
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

function identityProblem(state: IdentityActionState): Failed | null {
  if (state.status === "outcome") {
    return state.result === "saved" || state.result === "uploaded"
      ? null
      : state.result === "locked"
        ? failed(
            "locked",
            "Your identity details can't be changed now. Rosuno has them.",
          )
        : failed("unavailable", PLEASE_RETRY);
  }
  if (state.status === "invalid") {
    const errors = firstErrors(state.errors);
    return failed(
      "invalid",
      Object.values(errors)[0] ?? "Check what you entered.",
      errors,
    );
  }
  if (
    state.status === "step-up-required" ||
    state.status === "sign-in-required"
  ) {
    return failed("signin", "Confirm it's you again to keep saving.");
  }
  return failed("unavailable", PLEASE_RETRY);
}

async function saveIdentityDetailsRun(input: {
  readonly jurisdictionId: string;
  readonly idType: string;
  readonly dateOfBirth: string;
}): Result<IdentitySlice> {
  const form = new FormData();
  form.set("jurisdiction", input.jurisdictionId);
  form.set("id_type", input.idType);
  form.set("date_of_birth", input.dateOfBirth);
  const problem = identityProblem(
    await saveIdentityItem(IDENTITY_SOURCES, form),
  );
  if (problem !== null) {
    return problem;
  }
  return { ok: true, slice: await readIdentity() };
}

// The form carries: item, side, document (the file, already prepared on the
// device within the platform's size ceiling).
async function uploadIdentitySideRun(form: FormData): Result<IdentitySlice> {
  const problem = identityProblem(
    await uploadIdentityDocument(IDENTITY_SOURCES, form),
  );
  if (problem !== null) {
    return problem;
  }
  return { ok: true, slice: await readIdentity() };
}

// The applicant's own file as bytes, for an on-screen preview (the page may
// not load images from other origins, so the server reads the private file
// and hands it back; a short-lived signed address is never shown).
async function previewIdentityFileRun(input: {
  readonly resourceId: string;
}): Promise<
  | { readonly ok: true; readonly mimeType: string; readonly base64: string }
  | Failed
> {
  const form = new FormData();
  form.set("resource", input.resourceId);
  const state = await openIdentityDocument(IDENTITY_SOURCES, form);
  if (state.status !== "download") {
    return failed("unavailable", "Preview isn't available right now.");
  }
  try {
    const response = await fetch(state.url, { cache: "no-store" });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !/^(image\/(png|jpeg))$/.test(type)) {
      return failed("unavailable", "Preview isn't available for this file.");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 1_100_000) {
      return failed("unavailable", "Preview isn't available for this file.");
    }
    let binary = "";
    for (let at = 0; at < bytes.length; at += 8192) {
      binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
    }
    return { ok: true, mimeType: type, base64: btoa(binary) };
  } catch {
    return failed("unavailable", "Preview isn't available right now.");
  }
}

// ---------------------------------------------------------------------------
// Practice areas
// ---------------------------------------------------------------------------

function areaProblem(state: PracticeAreaActionState): Failed | null {
  switch (state.status) {
    case "outcome":
      return state.outcome === "applied" ||
        state.outcome === "created" ||
        state.outcome === "unchanged"
        ? null
        : state.outcome === "locked"
          ? failed("locked", "This can't be changed now.")
          : state.outcome === "conflict"
            ? failed("busy", PLEASE_RETRY)
            : failed("unavailable", PLEASE_RETRY);
    case "batch":
      return state.results.every(
        (r) =>
          r.saved === "created" ||
          r.saved === "applied" ||
          r.saved === "unchanged",
      )
        ? null
        : failed("unavailable", PLEASE_RETRY);
    case "document":
      return state.result === "uploaded"
        ? null
        : failed(
            "unavailable",
            state.result === "held"
              ? "This can't be changed now."
              : "That file couldn't be added. Try again.",
          );
    case "invalid": {
      const errors = firstErrors(state.errors);
      return failed(
        "invalid",
        Object.values(errors)[0] ?? "Check what you entered.",
        errors,
      );
    }
    case "step-up-required":
    case "sign-in-required":
      return failed("signin", "Confirm it's you again to keep saving.");
    default:
      return failed("unavailable", PLEASE_RETRY);
  }
}

// Chooses one practice area in the given licensed states (one draft each).
async function chooseAreaRun(input: {
  readonly practiceAreaId: string;
  readonly jurisdictionIds: readonly string[];
}): Result<AreasSlice> {
  const form = new FormData();
  for (const id of input.jurisdictionIds) {
    form.append("area", `${id}:${input.practiceAreaId}`);
  }
  const problem = areaProblem(
    await startPracticeAreaRequests(PRACTICE_AREA_SOURCES, form),
  );
  return problem ?? { ok: true, slice: await readAreas() };
}

async function dropAreaRun(input: {
  readonly requestIds: readonly string[];
}): Result<AreasSlice> {
  for (const id of input.requestIds) {
    const form = new FormData();
    form.set("request", id);
    const problem = areaProblem(
      await withdrawPracticeAreaRequest(PRACTICE_AREA_SOURCES, form),
    );
    if (problem !== null) {
      return problem;
    }
  }
  return { ok: true, slice: await readAreas() };
}

// Saves one draft's own details: specializations, and what configuration
// asks for (statement, answers, acknowledgments).
async function saveDraftRun(input: {
  readonly requestIds: readonly string[];
  readonly statement: string;
  readonly answers: Readonly<Record<string, string>>;
  readonly acknowledgedKeys: readonly string[];
  readonly subcategoryIds: readonly string[];
}): Result<AreasSlice> {
  for (const id of input.requestIds) {
    const form = new FormData();
    form.set("request", id);
    form.set("statement", input.statement);
    for (const [key, value] of Object.entries(input.answers)) {
      form.set(`answer.${key}`, value);
    }
    for (const key of input.acknowledgedKeys) {
      form.set(`ack.${key}`, "yes");
    }
    for (const sub of input.subcategoryIds) {
      form.append("subcategory", sub);
    }
    const problem = areaProblem(
      await savePracticeAreaRequest(PRACTICE_AREA_SOURCES, form),
    );
    if (problem !== null) {
      return problem;
    }
  }
  return { ok: true, slice: await readAreas() };
}

// form: request, document (the file).
async function uploadAreaDocumentRun(form: FormData): Result<AreasSlice> {
  const problem = areaProblem(
    await uploadPracticeAreaDocument(PRACTICE_AREA_SOURCES, form),
  );
  return problem ?? { ok: true, slice: await readAreas() };
}

async function removeAreaDocumentRun(input: {
  readonly requestId: string;
  readonly resourceId: string;
}): Result<AreasSlice> {
  const form = new FormData();
  form.set("request", input.requestId);
  form.set("resource", input.resourceId);
  const state = await detachPracticeAreaDocument(PRACTICE_AREA_SOURCES, form);
  const problem = areaProblem(state);
  return problem ?? { ok: true, slice: await readAreas() };
}

// ---------------------------------------------------------------------------
// Whole application: a fresh read (the review) and the submission
// ---------------------------------------------------------------------------

async function refreshApplicationRun(): Result<ApplyModel> {
  const read = await readApplication();
  return read.status === "ready"
    ? { ok: true, slice: read.model }
    : failed("unavailable", PLEASE_RETRY);
}

async function submitApplicationRun(): Promise<{ readonly ok: true } | Failed> {
  const form = new FormData();
  form.set(SUBMIT_APPLICATION_INTENT.field, SUBMIT_APPLICATION_INTENT.value);
  const state = await submitApplicationForReview(
    ATTORNEY_PROFESSIONAL_SOURCES,
    form,
  );
  if (state.status === "saved") {
    revalidatePath("/attorney/professional");
    revalidatePath("/attorney");
    revalidatePath("/attorney/application");
    return { ok: true };
  }
  if (state.status === "invalid") {
    return failed(
      "invalid",
      "Something in your application still needs attention. Check the list above.",
    );
  }
  return professional(state) ?? failed("unavailable", PLEASE_RETRY);
}

// ---------------------------------------------------------------------------
// The exported actions: each one goes through the gate
// ---------------------------------------------------------------------------

export async function savePersonal(
  ...args: Parameters<typeof savePersonalRun>
) {
  return gated(() => savePersonalRun(...args));
}

export async function saveAdmission(
  ...args: Parameters<typeof saveAdmissionRun>
) {
  return gated(() => saveAdmissionRun(...args));
}

export async function savePolicy(...args: Parameters<typeof savePolicyRun>) {
  return gated(() => savePolicyRun(...args));
}

export async function saveIdentityDetails(
  ...args: Parameters<typeof saveIdentityDetailsRun>
) {
  return gated(() => saveIdentityDetailsRun(...args));
}

export async function uploadIdentitySide(
  ...args: Parameters<typeof uploadIdentitySideRun>
) {
  return gated(() => uploadIdentitySideRun(...args));
}

export async function previewIdentityFile(
  ...args: Parameters<typeof previewIdentityFileRun>
) {
  return gated(() => previewIdentityFileRun(...args));
}

export async function chooseArea(...args: Parameters<typeof chooseAreaRun>) {
  return gated(() => chooseAreaRun(...args));
}

export async function dropArea(...args: Parameters<typeof dropAreaRun>) {
  return gated(() => dropAreaRun(...args));
}

export async function saveDraft(...args: Parameters<typeof saveDraftRun>) {
  return gated(() => saveDraftRun(...args));
}

export async function uploadAreaDocument(
  ...args: Parameters<typeof uploadAreaDocumentRun>
) {
  return gated(() => uploadAreaDocumentRun(...args));
}

export async function removeAreaDocument(
  ...args: Parameters<typeof removeAreaDocumentRun>
) {
  return gated(() => removeAreaDocumentRun(...args));
}

export async function refreshApplication(
  ...args: Parameters<typeof refreshApplicationRun>
) {
  return gated(() => refreshApplicationRun(...args));
}

export async function submitApplication(
  ...args: Parameters<typeof submitApplicationRun>
) {
  return gated(() => submitApplicationRun(...args));
}
