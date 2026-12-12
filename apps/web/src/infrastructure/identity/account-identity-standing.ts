// The account's own identity standing in one read (DEV-001 assignment 1).
//
// The one database function account_identity_standing returns, for the
// request's own authenticated account (it reads only through auth.uid(), as
// the caller, under the same row policies as a direct read), the account's
// User row and the Client, Attorney and Staff profile rows keyed by that
// User row, at most two rows each so that a duplicate stays detectable. It
// replaces the User read followed by the profile reads of each identity
// source. It is called only after the caller's fresh Auth read has named the
// subject and its confirmed email: a source never reaches it otherwise.
//
// A failed call, an answer that is not the expected shape, or a row that is
// not a record cannot be read and throws; each source turns that into its own
// fixed "unavailable".

import type { SupabaseClient } from "@supabase/supabase-js";

export const IDENTITY_STANDING_FUNCTION = "account_identity_standing";

export type IdentityStandingClient = Pick<SupabaseClient, "rpc">;

export type IdentityStanding = {
  readonly users: readonly unknown[];
  readonly staff: readonly unknown[];
  readonly attorney: readonly unknown[];
  readonly client: readonly unknown[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rowsOf(value: unknown): readonly unknown[] {
  if (!Array.isArray(value) || value.length > 2) {
    throw new Error("unreadable");
  }
  return Object.freeze([...value]);
}

export async function readIdentityStanding(
  client: IdentityStandingClient,
): Promise<IdentityStanding> {
  const { data, error } = await client.rpc(IDENTITY_STANDING_FUNCTION);
  if (error !== null || !isRecord(data)) {
    throw new Error("unreadable");
  }
  return Object.freeze({
    users: rowsOf(data.users),
    staff: rowsOf(data.staff),
    attorney: rowsOf(data.attorney),
    client: rowsOf(data.client),
  });
}
