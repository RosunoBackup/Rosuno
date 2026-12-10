"use client";

// Picks the step's content (DEV-001, the application redesign).

import { AreasStep } from "./areas-step.tsx";
import { CredentialsStep } from "./credentials-step.tsx";
import { PersonalStep } from "./personal-step.tsx";
import type { ApplyStep } from "./readiness.ts";
import { SubmitStep } from "./submit-step.tsx";

export function StepContent({
  step,
  sending,
  onSend,
  onSent,
  onFailed,
}: {
  readonly step: ApplyStep;
  readonly sending: boolean;
  readonly onSend: () => void;
  readonly onSent: () => void;
  readonly onFailed: () => void;
}) {
  switch (step) {
    case "personal":
      return <PersonalStep />;
    case "credentials":
      return <CredentialsStep />;
    case "practice-areas":
      return <AreasStep />;
    default:
      return (
        <SubmitStep
          sending={sending}
          onSend={onSend}
          onSent={onSent}
          onFailed={onFailed}
        />
      );
  }
}
