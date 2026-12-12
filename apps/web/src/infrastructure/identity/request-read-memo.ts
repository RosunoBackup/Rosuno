// DEV-001 performance pass (P1): one server render asks the database the same
// read-only question many times (the signed-in Auth user, the User row, the
// profile rows...), once per independent data source. This fetch, given to
// the request's Supabase client, answers an identical read-only request a
// second time from the first answer, within one request only.
//
// What is shared, and why it is safe:
// - Only reads: a GET to the data API (/rest/v1/..., which cannot write; the
//   data API runs every GET in a read-only transaction) and the GET of the
//   request's own Auth user (/auth/v1/user). Database function calls (POST)
//   are never shared: each is always asked, except the one read-only,
//   argument-less account_identity_standing, which replaces the identity
//   GETs and is shared like them.
// - Identical means the same method, URL and every header (the caller's
//   token among them), so one caller's answer never reaches another caller.
// - A write forgets every stored answer first, so a read made after it in the
//   same request is asked afresh. In a page render ("render" mode) a write is
//   a request that changes rows directly (a non-GET carrying the data API's
//   "return=" preference, any PATCH, PUT or DELETE) or any other Auth or
//   storage request (a token refresh, a sign-out); a database function call
//   keeps the stored answers, so one render reads its identity once while its
//   function calls (each asked afresh) decide every state shown. In a Server
//   Action ("action" mode), where a command is followed by a fresh render in
//   the same request, every non-GET request forgets every stored answer.
// - Only successful answers are kept; a failure is never replayed to a later
//   caller, and a request carrying its own abort signal is never shared.
// - The store lives for one request (React's request cache); outside a
//   request scope no store is used at all (supabase-server.ts).

// DEV-001 assignment 1: the account's own User and profile rows in one
// function call (account_identity_standing: security invoker, argument-less,
// read-only). It is answered from the first answer like the reads it
// replaces, with the same forgetting rules (a write forgets it).
const IDENTITY_STANDING_PATH = "/rest/v1/rpc/account_identity_standing";

export type ReadMemoMode = "render" | "action";

// DEV-001 assignment 1: in a page render only, the signed-in caller's own
// read functions that the database declares STABLE (so they cannot write: the
// layout and the page of one render ask several of them for the same answer).
// Each is answered from the first answer of the same caller within the render,
// exactly like the GET reads; a Server Action never shares them.
const STABLE_RENDER_READS: ReadonlySet<string> = new Set([
  "notification_center",
  "notification_unread_count",
  "client_requests",
  "client_talk_now_consultation",
  "client_time_zone",
  "client_consultations",
  "client_saved_attorney_keys",
  "account_authenticator_replacement",
]);
const RPC_PREFIX = "/rest/v1/rpc/";

type Snapshot = {
  readonly status: number;
  readonly statusText: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: ArrayBuffer;
};

export type ReadMemo = {
  readonly fetch: typeof fetch;
  // How many requests were answered from the store and how many went out.
  readonly stats: () => { readonly shared: number; readonly sent: number };
};

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  const own =
    init?.method ??
    (typeof Request !== "undefined" && input instanceof Request
      ? input.method
      : "GET");
  return own.toUpperCase();
}

function urlOf(input: RequestInfo | URL): URL | null {
  try {
    if (typeof input === "string") return new URL(input);
    if (input instanceof URL) return new URL(input.href);
    return new URL(input.url);
  } catch {
    return null;
  }
}

function headerPairsOf(input: RequestInfo | URL, init?: RequestInit): string[] {
  const merged = new Headers(
    typeof Request !== "undefined" && input instanceof Request
      ? input.headers
      : undefined,
  );
  new Headers(init?.headers).forEach((value, name) => merged.set(name, value));
  const pairs: string[] = [];
  merged.forEach((value, name) => pairs.push(`${name}:${value}`));
  return pairs.sort();
}

// The key of a shareable read, or null when the request is not one.
export function readKeyOf(
  input: RequestInfo | URL,
  init?: RequestInit,
  mode: ReadMemoMode = "action",
): string | null {
  if (init?.signal) return null;
  if (typeof Request !== "undefined" && input instanceof Request) {
    // A prepared Request may carry a body stream or a signal of its own.
    return null;
  }
  const url = urlOf(input);
  if (url === null) return null;
  const method = methodOf(input, init);
  const path = url.pathname;
  if (method === "POST" && path === IDENTITY_STANDING_PATH) {
    // The one database function shared like a read: the caller's own
    // identity standing, a read-only, argument-less function.
    const body = init?.body;
    if (body !== undefined && body !== null && body !== "{}") return null;
    return [method, url.href, headerPairsOf(input, init).join("\n")].join(
      "\n\n",
    );
  }
  if (
    method === "POST" &&
    mode === "render" &&
    path.startsWith(RPC_PREFIX) &&
    STABLE_RENDER_READS.has(path.slice(RPC_PREFIX.length))
  ) {
    const body = init?.body;
    if (body !== undefined && body !== null && typeof body !== "string") {
      return null;
    }
    return [
      method,
      url.href,
      headerPairsOf(input, init).join("\n"),
      body ?? "",
    ].join("\n\n");
  }
  if (method !== "GET") return null;
  if (!(path.startsWith("/rest/v1/") || path === "/auth/v1/user")) return null;
  if (init?.body !== undefined && init.body !== null) return null;
  return [method, url.href, headerPairsOf(input, init).join("\n")].join("\n\n");
}

function responseOf(snapshot: Snapshot): Response {
  return new Response(snapshot.body.slice(0), {
    status: snapshot.status,
    statusText: snapshot.statusText,
    headers: snapshot.headers.map(([name, value]): [string, string] => [
      name,
      value,
    ]),
  });
}

// Whether a non-shareable request leaves the stored answers in place: in a
// render, a database function call through the data API (a POST that asks
// for no changed rows back).
function keepsAnswers(
  mode: ReadMemoMode,
  input: RequestInfo | URL,
  init?: RequestInit,
): boolean {
  if (mode !== "render") return false;
  if (typeof Request !== "undefined" && input instanceof Request) return false;
  const url = urlOf(input);
  if (url === null || !url.pathname.startsWith("/rest/v1/")) return false;
  if (methodOf(input, init) !== "POST") return false;
  const prefer = new Headers(init?.headers).get("prefer") ?? "";
  return !/\breturn=/i.test(prefer);
}

export function createReadMemo(
  base: typeof fetch = (...args) => fetch(...args),
  mode: ReadMemoMode = "action",
): ReadMemo {
  const store = new Map<string, Promise<Snapshot | null>>();
  let shared = 0;
  let sent = 0;
  const memoFetch: typeof fetch = async (input, init) => {
    const key = readKeyOf(input, init, mode);
    if (key === null) {
      // Not a shareable read: unless the mode keeps them for this request,
      // every stored answer is forgotten first.
      if (!keepsAnswers(mode, input, init)) store.clear();
      sent += 1;
      return base(input, init);
    }
    const held = store.get(key);
    if (held !== undefined) {
      const snapshot = await held;
      if (snapshot !== null) {
        shared += 1;
        return responseOf(snapshot);
      }
    }
    sent += 1;
    const response = base(input, init);
    const pending = response.then(
      async (answer): Promise<Snapshot | null> => {
        if (!answer.ok) return null;
        const headers: [string, string][] = [];
        answer.headers.forEach((value, name) => headers.push([name, value]));
        return {
          status: answer.status,
          statusText: answer.statusText,
          headers,
          body: await answer.clone().arrayBuffer(),
        };
      },
      () => null,
    );
    // A failed answer settles as null: the next identical read is sent
    // afresh and takes its place.
    store.set(key, pending);
    return response;
  };
  return Object.freeze({
    fetch: memoFetch,
    stats: () => Object.freeze({ shared, sent }),
  });
}
