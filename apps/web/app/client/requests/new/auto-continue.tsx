"use client";

// DEV-001 (owner booking correction): a booking never asks the client to pick
// or describe a legal matter. This page is reached only when the booking's own
// matter could not be made in the same step (for example after a refresh of an
// older link). It posts the booking's exact selection to the same Continue
// action the profile uses, once, and goes on to the Review the action names.
// If the action cannot make the matter (its answer is this very page), the
// fallback below is shown instead; it never loops.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { continueBookingAction } from "../../../(public)/attorneys/[attorney]/actions.ts";

export function AutoContinue({
  fields,
  here,
  fallback,
}: {
  readonly fields: readonly (readonly [string, string])[];
  readonly here: string;
  readonly fallback: ReactNode;
}) {
  const router = useRouter();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    const key = `rosuno.auto-continue:${here}`;
    try {
      // The guard that stops a loop lasts half a minute: a slow or failed
      // attempt must not block every later try in this tab.
      const earlier = Number(window.sessionStorage.getItem(key));
      if (Number.isFinite(earlier) && earlier > Date.now() - 30000) {
        setFailed(true);
        return;
      }
      window.sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // Storage unavailable: still try once.
    }
    const body = new FormData();
    for (const [name, value] of fields) {
      body.append(name, value);
    }
    continueBookingAction({ destination: null }, body).then(
      (answer) => {
        if (answer.destination === null || answer.destination === here) {
          setFailed(true);
          return;
        }
        try {
          window.sessionStorage.removeItem(key);
        } catch {
          // Nothing to clear.
        }
        router.replace(answer.destination);
      },
      () => setFailed(true),
    );
  }, [fields, here, router]);
  if (failed) {
    return <>{fallback}</>;
  }
  return (
    <p className="sm muted l-mt14" role="status" aria-live="polite">
      Getting your request ready…
    </p>
  );
}
