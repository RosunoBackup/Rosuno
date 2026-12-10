// The shapes the application's save actions answer with (DEV-001, the
// application redesign). Kept out of the server-action module, which may
// only export functions.

export type Saved<T> = { readonly ok: true; readonly slice: T };

export type FailureKind =
  "invalid" | "locked" | "signin" | "denied" | "busy" | "unavailable";

export type Failed = {
  readonly ok: false;
  readonly kind: FailureKind;
  // One plain sentence for the applicant.
  readonly message: string;
  // The first message per field, when the failure is about fields.
  readonly fieldErrors?: Readonly<Record<string, string>>;
};

// A gate's refusal comes back unchanged from the server action; this reads
// it (or an ordinary answer) as the one shape the screen handles.
export function answerOf<T>(
  answer: Saved<T> | Failed | { readonly status?: string },
): Saved<T> | Failed {
  if ("ok" in answer) {
    return answer;
  }
  return answer.status === "step-up-required"
    ? {
        ok: false,
        kind: "signin",
        message: "Confirm it's you again to keep saving.",
      }
    : {
        ok: false,
        kind: "unavailable",
        message: "That couldn't be saved just now. We'll try again.",
      };
}
