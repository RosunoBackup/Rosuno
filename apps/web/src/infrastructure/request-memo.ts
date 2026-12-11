// DEV-001: one answer per request for a read that cannot change while the
// request runs: who the signed-in account is, and which of the Rosuno
// roles it holds. A booking Continue asked the same identity questions of
// the database more than ten times (each a round trip), because a Server
// Action gets no help from React's render cache. The scope is the request
// itself (the request's own headers object, which lives and dies with it),
// so nothing is shared between requests or people, and a failed read is
// never remembered. Outside a request (tests, scripts) every call reads
// afresh, as before.
//
// Use it only for identity reads. A read that a step of the same request
// changes (an Intake, a Referral, a payment) must never go through it.

const FAILED = Promise.resolve(undefined);

const scopes = new WeakMap<object, Map<string, Promise<unknown>>>();

type HeadersFunction = () => Promise<object> | object;

let headersFunction: Promise<HeadersFunction | null> | null = null;

function requestHeaders(): Promise<HeadersFunction | null> {
  headersFunction ??= import("next/headers").then(
    (module) => module.headers as unknown as HeadersFunction,
    () => null,
  );
  return headersFunction;
}

export async function oncePerRequest<T>(
  key: string,
  load: () => Promise<T>,
): Promise<T> {
  let scope: Map<string, Promise<unknown>>;
  try {
    const headers = await requestHeaders();
    if (headers === null) {
      return await load();
    }
    // Next hands one stable object per request for the same request store.
    const holder = headers();
    await holder; // rejects outside a request: then nothing is remembered
    scope = scopes.get(holder) ?? new Map();
    scopes.set(holder, scope);
  } catch {
    return await load();
  }
  const known = scope.get(key);
  if (known !== undefined && known !== FAILED) {
    return (await known) as T;
  }
  const pending = load();
  scope.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    scope.set(key, FAILED);
    throw error;
  }
}
