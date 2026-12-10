// The application's server reads (DEV-001, the application redesign).
//
// One request-scoped read of what the application shows, in parallel, built
// from the same use cases the earlier application read through, and the
// narrower slices the save actions send back after a change (so a save does
// not re-read the whole application). Every read decides access itself
// (the request's own session, account and profile); nothing here accepts an
// identity or a record from the browser.

import {
  resolveIdentityStep,
  type IdentityEntry,
} from "../../../../src/application/attorney-identity.ts";
import {
  resolveCredentialChoices,
  resolveProfessionalSetup,
  type CredentialChoices,
} from "../../../../src/application/attorney-professional.ts";
import {
  resolvePracticeAreaOverview,
  resolvePracticeAreaRequest,
  type RequestSummary,
} from "../../../../src/application/practice-areas.ts";
import { resolveAccountStanding } from "../../../../src/application/workspace-routing.ts";
import { ACCOUNT_STANDING_SOURCES } from "../../../../src/infrastructure/identity/account-standing-source.ts";
import { isPreProductionEnvironment } from "../../../../src/infrastructure/environment/environment-configuration.ts";
import { IDENTITY_SOURCES } from "../../../../src/infrastructure/professional/identity-adapter.ts";
import { ATTORNEY_PROFESSIONAL_SOURCES } from "../../../../src/infrastructure/professional/attorney-professional-adapter.ts";
import { PRACTICE_AREA_SOURCES } from "../../../../src/infrastructure/professional/practice-area-adapter.ts";
import {
  admissionsOf,
  policiesOf,
  type ApplyAreas,
  type ApplyDraft,
  type ApplyModel,
} from "./model.ts";

export type ClaimsSlice = Pick<
  ApplyModel,
  "details" | "jurisdictions" | "licences" | "policies" | "editable"
>;
export type AreasSlice = { readonly areas: ApplyAreas | null };
export type IdentitySlice = { readonly identity: readonly IdentityEntry[] };

type Setup = Awaited<ReturnType<typeof resolveProfessionalSetup>>;
export type ReadySetup = Extract<Setup, { status: "ready" }>;

export function claimsSliceOf(view: ReadySetup): ClaimsSlice {
  return Object.freeze({
    editable: view.editable,
    details: Object.freeze({
      displayName: view.details.displayName,
      years: view.details.yearsExperience,
    }),
    jurisdictions: view.jurisdictions,
    licences: admissionsOf(view.licenses, view.jurisdictionNotes),
    policies: policiesOf(view.insurance),
  });
}

export async function readClaims(): Promise<{
  readonly view: ReadySetup;
  readonly slice: ClaimsSlice;
} | null> {
  const view = await resolveProfessionalSetup(ATTORNEY_PROFESSIONAL_SOURCES);
  return view.status === "ready" ? { view, slice: claimsSliceOf(view) } : null;
}

const GAP_WORDS = {
  statement: "your statement",
  acknowledgment: "an acknowledgment",
  document: "a supporting document",
} as const;

async function draftOf(summary: RequestSummary): Promise<ApplyDraft> {
  const asks =
    summary.requirements !== null &&
    (summary.requirements.statementRequired ||
      summary.requirements.questions.length > 0 ||
      summary.requirements.acknowledgments.length > 0 ||
      summary.requirements.documentsMax > 0);
  let gaps: string[] = summary.complete ? [] : ["what Rosuno asks for"];
  let documents: ApplyDraft["documents"] = [];
  let canUpload = false;
  if (asks) {
    const read = await resolvePracticeAreaRequest(
      PRACTICE_AREA_SOURCES,
      summary.id,
    );
    if (read.status === "ready") {
      gaps = read.gaps.map((gap) =>
        gap.kind === "answer"
          ? gap.label
          : gap.kind === "statement"
            ? GAP_WORDS.statement
            : gap.kind === "acknowledgment"
              ? GAP_WORDS.acknowledgment
              : GAP_WORDS.document,
      );
      documents = read.documents
        .filter((document) => document.state === "available")
        .map((document) =>
          Object.freeze({
            resourceId: document.resourceId,
            mimeType: document.mimeType,
            byteSize: document.byteSize,
          }),
        );
      canUpload = read.canUpload;
    }
  }
  return Object.freeze({
    id: summary.id,
    jurisdictionId: summary.jurisdictionId,
    practiceAreaId: summary.practiceAreaId,
    statement: summary.statement ?? "",
    answers: summary.answers,
    acknowledgedKeys: summary.acknowledgedKeys,
    subcategoryIds: summary.subcategoryIds,
    requirements: asks ? summary.requirements : null,
    gaps,
    documents,
    canUpload,
  });
}

export async function readAreas(): Promise<AreasSlice> {
  const overview = await resolvePracticeAreaOverview(PRACTICE_AREA_SOURCES);
  if (overview.status !== "ready") {
    return { areas: null };
  }
  const drafts = await Promise.all(
    overview.requests
      .filter((r) => r.origin === "application" && r.state === "draft")
      .slice(0, 60)
      .map(draftOf),
  );
  return {
    areas: Object.freeze({
      options: overview.practiceAreas,
      subcategories: overview.subcategories.filter((sub) => sub.active),
      jurisdictions: overview.jurisdictions.map((j) =>
        Object.freeze({
          id: j.id,
          name: j.name,
          status: j.waitlist
            ? ("waitlist" as const)
            : j.paused === true
              ? ("paused" as const)
              : ("open" as const),
        }),
      ),
      drafts,
      held: [
        ...overview.memberships
          .filter((m) => m.status === "requested" || m.status === "authorised")
          .map((m) => ({
            practiceAreaId: m.practiceAreaId,
            jurisdictionId: m.jurisdictionId,
            status: m.status as string,
          })),
        ...overview.requests
          .filter(
            (r) =>
              r.kind === "area" &&
              r.state !== "draft" &&
              r.state !== "withdrawn" &&
              r.state !== "denied",
          )
          .map((r) => ({
            practiceAreaId: r.practiceAreaId,
            jurisdictionId: r.jurisdictionId,
            status: r.state as string,
          })),
      ],
      canRequest: overview.canRequest,
    }),
  };
}

export async function readIdentity(): Promise<IdentitySlice> {
  const view = await resolveIdentityStep(IDENTITY_SOURCES);
  return { identity: view.status === "ready" ? view.entries : [] };
}

export type ApplicationRead =
  | {
      readonly status: "ready";
      readonly view: ReadySetup;
      readonly model: ApplyModel;
    }
  | { readonly status: "other"; readonly view: Setup };

// The whole application, every read in parallel.
export async function readApplication(): Promise<ApplicationRead> {
  const view = await resolveProfessionalSetup(ATTORNEY_PROFESSIONAL_SOURCES);
  if (view.status !== "ready") {
    return { status: "other", view };
  }
  const [areas, identity, choices, standing] = await Promise.all([
    readAreas(),
    readIdentity(),
    resolveCredentialChoices(ATTORNEY_PROFESSIONAL_SOURCES),
    resolveAccountStanding(ACCOUNT_STANDING_SOURCES),
  ]);
  const names = view.accountNames ?? null;
  const email = standing.status === "ready" ? standing.email : "";
  const fallback =
    standing.status === "ready" ? (standing.displayName ?? "") : "";
  const [fallbackFirst = "", ...fallbackRest] = fallback.split(" ");
  const model: ApplyModel = Object.freeze({
    ...claimsSliceOf(view),
    account: Object.freeze({
      firstName: names?.firstName ?? fallbackFirst,
      lastName: names?.lastName ?? fallbackRest.join(" "),
      email,
    }),
    choices: choices as CredentialChoices,
    identity: identity.identity,
    areas: areas.areas,
    testEnvironment: isPreProductionEnvironment(),
  });
  return { status: "ready", view, model };
}
