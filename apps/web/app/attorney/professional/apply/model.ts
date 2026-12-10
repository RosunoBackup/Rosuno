// The attorney application's model (DEV-001, the application redesign).
//
// Plain, serializable data the application flow keeps on the client and the
// save actions send back: the saved application as the server read it. The
// shapes are built from the same reads the earlier application used; nothing
// here reads, writes or decides anything the database decides. What the
// applicant sees as "complete" or "missing" is a reading aid computed from
// this model (readiness.ts); the database checks the submission again.

import type { IdentityEntry } from "../../../../src/application/attorney-identity.ts";
import type {
  CredentialChoices,
  InsuranceView,
  LicenseView,
  Option,
} from "../../../../src/application/attorney-professional.ts";
import type {
  Requirements,
  Subcategory,
} from "../../../../src/application/practice-areas.ts";

export type ApplyAdmission = {
  readonly id: string;
  readonly jurisdictionId: string;
  readonly jurisdiction: string;
  readonly number: string;
  readonly type: string;
  // Calendar dates as ISO text ("" when none).
  readonly admitted: string;
  readonly expires: string;
  // Whether the record can still be revised (not checked by review staff).
  readonly editable: boolean;
  readonly flagged: boolean;
  readonly waitlist: boolean;
  readonly paused: boolean;
  readonly updatedAt: string;
};

// One policy as the applicant thinks of it: once, for the states it covers
// (stored as one claim per state).
export type ApplyPolicy = {
  readonly key: string;
  readonly ids: readonly string[];
  readonly carrier: string;
  readonly policy: string;
  readonly coverageType: string;
  readonly perClaim: string;
  readonly total: string;
  readonly currency: string;
  readonly from: string;
  readonly until: string;
  readonly jurisdictionIds: readonly string[];
  readonly editable: boolean;
};

export type ApplyDocument = {
  readonly resourceId: string;
  readonly mimeType: string | null;
  readonly byteSize: number | null;
};

export type ApplyDraft = {
  readonly id: string;
  readonly jurisdictionId: string;
  readonly practiceAreaId: string;
  readonly statement: string;
  readonly answers: Readonly<Record<string, string>>;
  readonly acknowledgedKeys: readonly string[];
  readonly subcategoryIds: readonly string[];
  readonly requirements: Requirements | null;
  // What the draft still lacks (words), from the request's own read.
  readonly gaps: readonly string[];
  readonly documents: readonly ApplyDocument[];
  readonly canUpload: boolean;
};

export type ApplyJurisdiction = {
  readonly id: string;
  readonly name: string;
  readonly status: "open" | "waitlist" | "paused";
};

export type ApplyHeld = {
  readonly practiceAreaId: string;
  readonly jurisdictionId: string;
  readonly status: string;
};

export type ApplyAreas = {
  readonly options: readonly Option[];
  readonly subcategories: readonly Subcategory[];
  readonly jurisdictions: readonly ApplyJurisdiction[];
  readonly drafts: readonly ApplyDraft[];
  readonly held: readonly ApplyHeld[];
  readonly canRequest: boolean;
};

export type ApplyModel = {
  readonly editable: boolean;
  readonly account: {
    readonly firstName: string;
    readonly lastName: string;
    readonly email: string;
  };
  readonly details: { readonly displayName: string; readonly years: string };
  readonly jurisdictions: readonly Option[];
  readonly licences: readonly ApplyAdmission[];
  readonly policies: readonly ApplyPolicy[];
  readonly choices: CredentialChoices;
  readonly identity: readonly IdentityEntry[];
  // null when the practice areas could not be read.
  readonly areas: ApplyAreas | null;
  readonly testEnvironment: boolean;
};

const isWithdrawn = (claim: LicenseView | InsuranceView) =>
  claim.withdrawal !== undefined && claim.withdrawal !== null;

export function admissionsOf(
  licenses: readonly LicenseView[],
  notes: Readonly<Record<string, "waitlist" | "paused">> | undefined,
): ApplyAdmission[] {
  return licenses
    .filter((license) => !isWithdrawn(license))
    .map((license) =>
      Object.freeze({
        id: license.id,
        jurisdictionId: license.jurisdictionId,
        jurisdiction: license.jurisdiction,
        number: license.licenseNumber,
        type: license.licenseType,
        admitted: license.effectiveFrom,
        expires: license.effectiveUntil,
        editable: license.editable,
        flagged: license.correctable === true,
        waitlist:
          license.waitlist || notes?.[license.jurisdictionId] === "waitlist",
        paused:
          license.paused === true ||
          notes?.[license.jurisdictionId] === "paused",
        updatedAt: license.updatedAt ?? "",
      }),
    );
}

// The policies on file, one per policy however many states it covers.
export function policiesOf(insurance: readonly InsuranceView[]): ApplyPolicy[] {
  const groups = new Map<string, InsuranceView[]>();
  for (const record of insurance.filter((entry) => !isWithdrawn(entry))) {
    const key = [
      record.carrierName,
      record.policyReference,
      record.coverageType,
      record.perOccurrenceLimit,
      record.aggregateLimit,
      record.currencyCode,
      record.coverageFrom,
      record.coverageUntil,
    ].join("\u0001");
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return [...groups.entries()].map(([key, records]) =>
    Object.freeze({
      key,
      ids: records.map((record) => record.id),
      carrier: records[0].carrierName,
      policy: records[0].policyReference,
      coverageType: records[0].coverageType,
      perClaim: records[0].perOccurrenceLimit,
      total: records[0].aggregateLimit,
      currency: records[0].currencyCode,
      from: records[0].coverageFrom,
      until: records[0].coverageUntil,
      jurisdictionIds: records.map((record) => record.jurisdictionId),
      editable: records.every((record) => record.editable),
    }),
  );
}
