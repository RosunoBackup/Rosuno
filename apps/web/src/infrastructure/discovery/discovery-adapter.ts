// Server-only discovery and referral adapter (MVP-001 S5).
//
// Builds the discovery ports for one request. Every call goes through the
// request-scoped, unprivileged server client (the publishable key and the
// request's own cookie session, so an anonymous visitor calls as anon and a
// signed-in one as themselves): the three public discovery reads, the
// client's own attempt list, the PS-A2 environment accessor, and the one
// referral function. Each function is called by its literal name, exactly
// once in this module. No privileged credential or client is used or seen
// here, and nothing reads a table directly. Every call is bounded in time;
// anything that fails, throws, or is too slow is reported as unreadable, and
// the referral function's answer is read strictly against its own fixed
// outcomes; a malformed referral input is refused before anything is sent. Each such failure writes one log line naming the call and how it
// failed (the error code and HTTP status only, MVP-001 D-8), and nothing the
// call carried or answered. MVP-001 S6 PS-A3: and the public offer read
// (public_attorney_offers), called the same way. DEV-001 release 6 (pass
// 17b): and the public booking start times (public_attorney_booking_starts)
// and the cards' ratings (public_directory_card_ratings), called the same
// way.

import {
  REFERRAL_OUTCOMES,
  type BookingStartsInput,
  type CallAnswer,
  type DirectoryQueryInput,
  type DiscoveryReads,
  type DiscoverySources,
  type DiscoveryWrites,
  type ReferralInput,
  type Refinements,
} from "../../application/discovery.ts";
import {
  rowsResultOf,
  UNREADABLE_ROWS,
  withinDeadline,
  type RowsResult,
} from "../../application/professional-identity.ts";
import { CLIENT_INTAKE_SOURCES } from "../client/client-intake-adapter.ts";
import { readEnvironmentConfiguration } from "../environment/environment-configuration.ts";
import { SUPABASE_SERVER_SESSION_SOURCE } from "../identity/server-session-source.ts";
import { errorFieldsOf, type LogFields } from "../observability/log.ts";
import { logRequestEvent } from "../observability/request-log.ts";
import {
  boundedPort,
  CALL_DEADLINE_MS,
  checkDeadline,
  createDefaultRequestClient,
  type RequestClient,
  type RequestClientSource,
} from "../professional/professional-request-client.ts";

const CALL_FAILED = "discovery.call_failed";
const EXPIRED = Symbol("expired");

const REJECTED: CallAnswer = Object.freeze({ kind: "rejected" });
const UNREADABLE: CallAnswer = Object.freeze({ kind: "unreadable" });

// A PostgreSQL error code (SQLSTATE): five digits or capital letters.
const SQLSTATE = /^[0-9A-Z]{5}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function ownField(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && "value" in descriptor
    ? descriptor.value
    : undefined;
}

// A database error inside the call (its transaction rolled back), excluding
// connection-class errors and operator interventions.
function rejectedCall(result: unknown): boolean {
  const code = ownField(ownField(result, "error"), "code");
  const status = ownField(result, "status");
  return (
    typeof code === "string" &&
    SQLSTATE.test(code) &&
    !code.startsWith("08") &&
    !code.startsWith("57P") &&
    typeof status === "number" &&
    status >= 400 &&
    status <= 599
  );
}

// referral_create's one row, { outcome, referral_id }.
export function referralAnswerOf(result: unknown): CallAnswer {
  if (ownField(result, "error") !== null) {
    return rejectedCall(result) ? REJECTED : UNREADABLE;
  }
  const data = ownField(result, "data");
  if (!Array.isArray(data) || data.length !== 1) {
    return UNREADABLE;
  }
  const row = data[0];
  if (
    row === null ||
    typeof row !== "object" ||
    Array.isArray(row) ||
    Object.keys(row).length !== 2
  ) {
    return UNREADABLE;
  }
  const outcome = ownField(row, "outcome");
  const value = ownField(row, "referral_id");
  if (
    typeof outcome !== "string" ||
    !REFERRAL_OUTCOMES.some((entry) => entry === outcome) ||
    !(value === null || typeof value === "string")
  ) {
    return UNREADABLE;
  }
  return Object.freeze({ kind: "answer", outcome, value });
}

function failureOf(result: unknown): LogFields {
  const status = ownField(result, "status");
  return {
    ...errorFieldsOf(ownField(result, "error")),
    ...(typeof status === "number" ? { status } : {}),
  };
}

type Observation<T> = {
  readonly answer: T;
  readonly failure: LogFields | null;
};

// Runs one call within the deadline; a call that threw, failed, or ran out
// of time answers the fallback and writes one log line.
async function observed<T>(
  operation: string,
  deadlineMs: number,
  fallback: T,
  call: () => Promise<Observation<T>>,
): Promise<T> {
  const settled = await withinDeadline<Observation<T> | typeof EXPIRED>(
    async () => {
      try {
        return await call();
      } catch (error) {
        return {
          answer: fallback,
          failure: { outcome: "threw", ...errorFieldsOf(error) },
        };
      }
    },
    EXPIRED,
    deadlineMs,
  );
  if (settled === EXPIRED) {
    await logRequestEvent("warn", CALL_FAILED, {
      operation,
      outcome: "deadline",
    });
    return fallback;
  }
  if (settled.failure !== null) {
    await logRequestEvent("warn", CALL_FAILED, {
      operation,
      ...settled.failure,
    });
  }
  return settled.answer;
}

type QueryAnswer = { readonly data: unknown; readonly error: unknown };

function observedRead(
  operation: string,
  deadlineMs: number,
  query: () => PromiseLike<QueryAnswer>,
): Promise<RowsResult> {
  return observed(operation, deadlineMs, UNREADABLE_ROWS, async () => {
    const result = await query();
    const rows = rowsResultOf(result);
    return {
      answer: rows,
      failure:
        rows.kind === "rows"
          ? null
          : {
              outcome: result.error === null ? "malformed" : "error",
              ...failureOf(result),
            },
    };
  });
}

function observedWrite(
  operation: string,
  deadlineMs: number,
  call: () => PromiseLike<unknown>,
): Promise<CallAnswer> {
  return observed(operation, deadlineMs, UNREADABLE, async () => {
    const result = await call();
    const answer = referralAnswerOf(result);
    return {
      answer,
      failure:
        answer.kind === "answer"
          ? null
          : { outcome: answer.kind, ...failureOf(result) },
    };
  });
}

const isId = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);
const isOptionalId = (value: unknown): value is string | null =>
  value === null || isId(value);
// DEV-001 release 6 (pass 17b): an instant in ISO 8601 UTC form.
const isInstant = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{3})?Z$/.test(
    value,
  ) &&
  !Number.isNaN(Date.parse(value));
const isStartsInput = (input: BookingStartsInput): boolean =>
  isId(input.attorneyId) &&
  isId(input.jurisdictionId) &&
  typeof input.modality === "string" &&
  /^[a-z][a-z0-9_]{1,31}$/.test(input.modality) &&
  Number.isSafeInteger(input.durationMinutes) &&
  input.durationMinutes >= 1 &&
  input.durationMinutes <= 1440 &&
  isInstant(input.from) &&
  isInstant(input.to) &&
  Date.parse(input.from) < Date.parse(input.to) &&
  Date.parse(input.to) - Date.parse(input.from) <= 32 * 86_400_000;
const isPage = (value: unknown): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) >= 1 &&
  (value as number) <= 25;
const AVAILABILITY = Object.freeze(["any", "instant", "scheduled"]);
const PATHS = Object.freeze(["instant", "scheduled"]);
// DEV-001 pass 6: the refinements as the database checks them again.
const isRefinements = (value: Refinements): boolean =>
  value !== null &&
  typeof value === "object" &&
  (value.modality === null ||
    (typeof value.modality === "string" &&
      /^[a-z][a-z0-9_]{1,31}$/.test(value.modality))) &&
  (value.durationMinutes === null ||
    (Number.isSafeInteger(value.durationMinutes) &&
      value.durationMinutes >= 1 &&
      value.durationMinutes <= 1440)) &&
  (value.maxPriceMinor === null ||
    (Number.isSafeInteger(value.maxPriceMinor) &&
      value.maxPriceMinor >= 1 &&
      value.maxPriceMinor <= 1_000_000_000_000));

// DEV-001 reliability (owner report 2026-12-11): the public reads are the
// same for every visitor and each one is a heavy database function on a small
// instance. A hover prefetch followed by the click, the profile dialog over a
// directory that asked for the same cards, and several visitors looking at the
// same list used to repeat identical reads, queue behind one another and time
// out ("Something went wrong", cards that vanish). Identical public reads that
// are in flight or were answered in the last few seconds now share one
// database call; only an answered read is kept (a failure is never replayed),
// for a moment, so what visitors see is never more than a few seconds old.
// Bookings, referrals, matters and the environment identity are never shared.
const SHARED_READS: ReadonlySet<string> = new Set([
  "public_discovery_filters",
  "public_attorney_directory_filtered",
  "public_discovery_offer_options",
  "public_directory_card_details",
  "public_directory_card_ratings",
  "public_attorney_talk_now_lengths",
  "public_jurisdiction_hold_period",
  "public_attorney_profile",
  "public_attorney_offers",
  "public_attorney_practice_areas",
  "public_practice_area_presentations",
]);
export const SHARED_READ_TTL_MS = 6000;
// The catalogue of listed jurisdictions and practice areas (each area is
// checked against every attorney's eligibility) and the areas' page copy
// change only when staff or an attorney's standing changes: a minute is
// enough to keep them off every page view.
const SLOW_CHANGING_READS: ReadonlySet<string> = new Set([
  "public_discovery_filters",
  "public_practice_area_presentations",
]);
const SLOW_CHANGING_TTL_MS = 60000;
const SHARED_READ_LIMIT = 400;

type SharedEntry = { readonly at: number; readonly answer: Promise<unknown> };
type SharedMemo = Record<string, SharedEntry>;

function sharingClient(source: RequestClient, memo: SharedMemo): RequestClient {
  const rpc = (name: string, args?: Record<string, unknown>) => {
    if (!SHARED_READS.has(name)) {
      return source.rpc(name, args);
    }
    const key = `${name}|${JSON.stringify(args ?? null)}`;
    const now = Date.now();
    const kept = memo[key];
    const ttl = SLOW_CHANGING_READS.has(name)
      ? SLOW_CHANGING_TTL_MS
      : SHARED_READ_TTL_MS;
    if (kept !== undefined && now - kept.at < ttl) {
      return kept.answer;
    }
    // Keep the memo small: expired answers go when it grows.
    const keys = Object.keys(memo);
    if (keys.length >= SHARED_READ_LIMIT) {
      for (const old of keys) {
        if (now - memo[old].at >= SLOW_CHANGING_TTL_MS) {
          delete memo[old];
        }
      }
    }
    const forget = () => {
      if (memo[key]?.answer === answer) {
        delete memo[key];
      }
    };
    const answer: Promise<unknown> = Promise.resolve(
      source.rpc(name, args),
    ).then(
      (result) => {
        const failed =
          result === null ||
          typeof result !== "object" ||
          (result as { error?: unknown }).error !== null;
        if (failed) {
          forget();
        }
        return result;
      },
      (error: unknown) => {
        forget();
        throw error;
      },
    );
    memo[key] = { at: now, answer };
    return answer;
  };
  return { rpc } as unknown as RequestClient;
}

export function createDiscoveryReads(
  clientSource: RequestClientSource = createDefaultRequestClient,
  deadlineMs: number = CALL_DEADLINE_MS,
): () => Promise<DiscoveryReads | null> {
  checkDeadline(deadlineMs);
  const memo: SharedMemo = Object.create(null) as SharedMemo;
  return async () => {
    const raw: RequestClient | null = await withinDeadline(
      clientSource,
      null,
      deadlineMs,
    );
    if (raw === null) {
      return null;
    }
    const client = sharingClient(raw, memo);
    return boundedPort(
      {
        filters: () =>
          observedRead("public_discovery_filters", deadlineMs, () =>
            client.rpc("public_discovery_filters"),
          ),
        // DEV-001 pass 6: the directory with the client's refinements.
        directory: async (query: DirectoryQueryInput) =>
          isId(query.jurisdictionId) &&
          isOptionalId(query.practiceAreaId) &&
          AVAILABILITY.includes(query.availability) &&
          isPage(query.page) &&
          isRefinements(query.refinements)
            ? observedRead(
                "public_attorney_directory_filtered",
                deadlineMs,
                () =>
                  client.rpc("public_attorney_directory_filtered", {
                    p_jurisdiction_id: query.jurisdictionId,
                    p_practice_area_id: query.practiceAreaId,
                    p_availability: query.availability,
                    p_page: query.page,
                    p_modality: query.refinements.modality,
                    p_duration_minutes: query.refinements.durationMinutes,
                    p_max_listed_price_minor: query.refinements.maxPriceMinor,
                  }),
              )
            : UNREADABLE_ROWS,
        // DEV-001 pass 6: the menus' choices and the cards' facts.
        offerOptions: async (jurisdictionId: string) =>
          isId(jurisdictionId)
            ? observedRead("public_discovery_offer_options", deadlineMs, () =>
                client.rpc("public_discovery_offer_options", {
                  p_jurisdiction_id: jurisdictionId,
                }),
              )
            : UNREADABLE_ROWS,
        cardDetails: async (
          jurisdictionId: string,
          attorneyIds: readonly string[],
        ) =>
          isId(jurisdictionId) &&
          attorneyIds.length >= 1 &&
          attorneyIds.length <= 20 &&
          attorneyIds.every(isId) &&
          new Set(attorneyIds).size === attorneyIds.length
            ? observedRead("public_directory_card_details", deadlineMs, () =>
                client.rpc("public_directory_card_details", {
                  p_jurisdiction_id: jurisdictionId,
                  p_attorney_ids: [...attorneyIds],
                }),
              )
            : UNREADABLE_ROWS,
        // DEV-001 release 6 (pass 17b): the cards' ratings and one offer's
        // bookable start times (anon).
        cardRatings: async (
          jurisdictionId: string,
          attorneyIds: readonly string[],
        ) =>
          isId(jurisdictionId) &&
          attorneyIds.length >= 1 &&
          attorneyIds.length <= 20 &&
          attorneyIds.every(isId) &&
          new Set(attorneyIds).size === attorneyIds.length
            ? observedRead("public_directory_card_ratings", deadlineMs, () =>
                client.rpc("public_directory_card_ratings", {
                  p_jurisdiction_id: jurisdictionId,
                  p_attorney_ids: [...attorneyIds],
                }),
              )
            : UNREADABLE_ROWS,
        bookingStarts: async (input: BookingStartsInput) =>
          isStartsInput(input)
            ? observedRead("public_attorney_booking_starts", deadlineMs, () =>
                client.rpc("public_attorney_booking_starts", {
                  p_attorney_id: input.attorneyId,
                  p_jurisdiction_id: input.jurisdictionId,
                  p_modality: input.modality,
                  p_duration_minutes: input.durationMinutes,
                  p_from: input.from,
                  p_to: input.to,
                }),
              )
            : UNREADABLE_ROWS,
        // DEV-001 release 6 staging fixes (P4): the Talk Now lengths and the
        // jurisdiction's hold period (anon; durations and booleans only).
        talkNowLengths: async (attorneyId: string, jurisdictionId: string) =>
          isId(attorneyId) && isId(jurisdictionId)
            ? observedRead("public_attorney_talk_now_lengths", deadlineMs, () =>
                client.rpc("public_attorney_talk_now_lengths", {
                  p_attorney_id: attorneyId,
                  p_jurisdiction_id: jurisdictionId,
                }),
              )
            : UNREADABLE_ROWS,
        holdPeriod: async (jurisdictionId: string) =>
          isId(jurisdictionId)
            ? observedRead("public_jurisdiction_hold_period", deadlineMs, () =>
                client.rpc("public_jurisdiction_hold_period", {
                  p_jurisdiction_id: jurisdictionId,
                }),
              )
            : UNREADABLE_ROWS,
        profile: async (attorneyId: string, jurisdictionId: string | null) =>
          isId(attorneyId) && isOptionalId(jurisdictionId)
            ? observedRead("public_attorney_profile", deadlineMs, () =>
                client.rpc("public_attorney_profile", {
                  p_attorney_id: attorneyId,
                  p_jurisdiction_id: jurisdictionId,
                }),
              )
            : UNREADABLE_ROWS,
        // MVP-001 S6 PS-A3: the listed attorney's public offers.
        offers: async (attorneyId: string, jurisdictionId: string | null) =>
          isId(attorneyId) && isOptionalId(jurisdictionId)
            ? observedRead("public_attorney_offers", deadlineMs, () =>
                client.rpc("public_attorney_offers", {
                  p_attorney_id: attorneyId,
                  p_jurisdiction_id: jurisdictionId,
                }),
              )
            : UNREADABLE_ROWS,
        // DEV-001 pass 5: the public practice-area read (anon).
        practiceAreas: async (attorneyId: string, jurisdictionId: string) =>
          isId(attorneyId) && isId(jurisdictionId)
            ? observedRead("public_attorney_practice_areas", deadlineMs, () =>
                client.rpc("public_attorney_practice_areas", {
                  p_attorney_id: attorneyId,
                  p_jurisdiction_id: jurisdictionId,
                }),
              )
            : UNREADABLE_ROWS,
        // DEV-001 pass 7: the practice areas' home page copy (anon).
        areaPresentations: () =>
          observedRead("public_practice_area_presentations", deadlineMs, () =>
            client.rpc("public_practice_area_presentations"),
          ),
        clientReferrals: async (intakeId: string) =>
          isId(intakeId)
            ? observedRead("client_referrals", deadlineMs, () =>
                client.rpc("client_referrals", {
                  p_intake_id: intakeId,
                }),
              )
            : UNREADABLE_ROWS,
        // DEV-001 release 6 staging fixes (D-B): which of the caller's own
        // open legal matters can be booked with the attorney there.
        bookingMatters: async (
          attorneyId: string,
          jurisdictionId: string,
          intakeIds: readonly string[],
        ) =>
          isId(attorneyId) &&
          isId(jurisdictionId) &&
          intakeIds.length >= 1 &&
          intakeIds.length <= 50 &&
          intakeIds.every(isId) &&
          new Set(intakeIds).size === intakeIds.length
            ? observedRead("client_booking_matter_matches", deadlineMs, () =>
                client.rpc("client_booking_matter_matches", {
                  p_attorney_id: attorneyId,
                  p_jurisdiction_id: jurisdictionId,
                  p_intake_ids: [...intakeIds],
                }),
              )
            : UNREADABLE_ROWS,
        environmentIdentity: () =>
          observedRead("deployment_environment_identity", deadlineMs, () =>
            client.rpc("deployment_environment_identity"),
          ),
      },
      deadlineMs,
    );
  };
}

export function createDiscoveryWrites(
  clientSource: RequestClientSource = createDefaultRequestClient,
  deadlineMs: number = CALL_DEADLINE_MS,
): () => Promise<DiscoveryWrites | null> {
  checkDeadline(deadlineMs);
  return async () => {
    const client: RequestClient | null = await withinDeadline(
      clientSource,
      null,
      deadlineMs,
    );
    if (client === null) {
      return null;
    }
    return Object.freeze({
      createReferral: async (input: ReferralInput) =>
        isId(input.intakeId) &&
        isId(input.attorneyId) &&
        isId(input.jurisdictionId) &&
        isOptionalId(input.practiceAreaId) &&
        PATHS.includes(input.path) &&
        AVAILABILITY.includes(input.availability) &&
        isPage(input.page) &&
        isRefinements(input.refinements)
          ? // DEV-001 pass 6: the selection with the client's refinements.
            observedWrite("referral_create_filtered", deadlineMs, () =>
              client.rpc("referral_create_filtered", {
                p_intake_id: input.intakeId,
                p_attorney_id: input.attorneyId,
                p_jurisdiction_id: input.jurisdictionId,
                p_practice_area_id: input.practiceAreaId,
                p_path: input.path,
                p_availability_filter: input.availability,
                p_page: input.page,
                p_modality: input.refinements.modality,
                p_duration_minutes: input.refinements.durationMinutes,
                p_max_listed_price_minor: input.refinements.maxPriceMinor,
              }),
            )
          : REJECTED,
    } satisfies DiscoveryWrites);
  };
}

// The production sources: the trusted server session, the client intake
// sources (which decide the verified client and its Intakes), the
// request-scoped ports above, and the server-side environment setting.
export const DISCOVERY_SOURCES: DiscoverySources = Object.freeze({
  session: SUPABASE_SERVER_SESSION_SOURCE,
  clientIntake: CLIENT_INTAKE_SOURCES,
  reads: createDiscoveryReads(),
  writes: createDiscoveryWrites(),
  environment: () => readEnvironmentConfiguration(),
});
