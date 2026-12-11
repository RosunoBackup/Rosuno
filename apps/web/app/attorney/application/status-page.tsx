// The attorney application status (DEV-001).
//
// Rendered on the server for every request and never indexed. The attorney
// step-up gate runs first, as on every attorney page. Then the centralized
// account standing (src/application/workspace-routing.ts) reads, through the
// request's own session, the account's own Attorney Profile lifecycle stage
// and, in the applicant stage, the staff requests for more information (the
// existing P3-003 exact-key read), and the page shows the one fixed state
// that results, in the owner's UI/UX design (UIUX-HANDOFF-P2 build_p8,
// Apply.dc.html, application status): the application in progress, more
// information needed (each request as written for the applicant), under
// review, or approved; a suspended or removed profile sees the frame's own
// panel without workspace navigation. The page only reads: it changes
// nothing, reads no route parameter, query, header or cookie of its own, and
// each linked page decides its own access. Every stage is a record stage
// only: approval of the application is not verification, eligibility or
// bookability, which are tracked separately.
//
// DEV-001 release 4 (UX plan WP1 1.1 and 1.8): the applicant hub, in the
// design's application frame with the applicant's own navigation (the
// attorney workspace's Overview sends every attorney who is not approved
// here): the design's progress line, then its status cards, each with its
// pill and next action, from existing reads only: the application (the
// standing above and the application history), verification (each licence
// and insurance policy with its recorded check, from the professional
// setup read), practice areas (each area and jurisdiction, from the
// practice-area overview), setup (the attorney's own weekly hours, which
// an applicant may already set, and fees, which open once approved) and
// Talk Now (its state once approved). A card whose read is unavailable says
// so; nothing is claimed.
//
// DEV-001 release 4 (pass 15c; the owner's directive): the setup card no
// longer shows "Locked" to an applicant: weekly hours and time off can be
// set now (the schedule read is made at every stage), and fees say plainly
// that they open after approval.
//
// DEV-001 release 5 (the owner's directive of 2026-11-30): a declined
// application (a removed profile whose removal was the review's decline)
// shows that it wasn't approved, the date and the message review staff
// wrote, and that applying again goes through Rosuno support; fees can be
// prepared before approval (shown to nobody until the profile is listed),
// so the setup card offers them at every stage, and Talk Now still waits
// for approval and listing.
//
// DEV-001 release 5, pass 16b (the owner's directive: a restricted
// applicant workspace with status and next steps, where the applicant
// prepares the profile): before approval the page is the applicant's
// Overview, the landing of a sent application: the status cards, then
// "Prepare your profile" (id prepare): the headline and biography in the
// profile editor with its live preview of the real directory card and
// public profile page (the name and years in practice are the
// application's, shown, not edited here), the photo, fees and weekly hours,
// each offered exactly as its own read answers (an item the server doesn't
// allow at this stage is shown locked, with why), and nothing in it says or
// suggests the profile is public: the editor marks it "Not shown to
// clients yet" and the section says clients see none of it until approval
// and listing. The setup card is shown once approved, as before.

// DEV-001 release 6, pass 18a (the owner's directive of 2026-12-01 on the
// applicant workspace; decision register row 38, Go live; the adopted
// amendment of DEC-20261201-MFA-ACTIVATION): the page's head is the
// account-preparation checklist and marketplace activation panel
// (ActivationPanel, the same one the approved attorney's Overview shows): the
// state in words (in progress, under review, more information needed with
// each requested item linked to the section it concerns, approved with
// preparation left, preparation complete while the review continues, ready
// to go live, live, paused), public listing and booking readiness each on
// its own line, the items by who acts (From you with direct links, completed
// from the reads; Waiting on Rosuno, never an attorney task; Done; Not
// applicable), and, once every requirement is met, Go live (the database's
// own readiness read decides it, and the command again). The profile is
// prepared in the application's About you section (and the Public profile
// after approval), so "Prepare your profile" and the setup and Talk Now
// cards are gone; the review, verification and practice-area cards stay
// below as the application's details.

import type { ReactNode } from "react";

import { resolveOwnPhoto } from "../../../src/application/attorney-photo.ts";
import {
  resolveApplicationHistory,
  resolveListingReadiness,
  resolveProfessionalSetup,
} from "../../../src/application/attorney-professional.ts";
import {
  hasWeeklyHours,
  resolveAttorneySchedule,
  resolveOfferingMode,
} from "../../../src/application/attorney-schedule.ts";
import { resolveAttorneyOffers } from "../../../src/application/consultation-offers.ts";
import { informationItemsOf } from "../../../src/application/information-request-items.ts";
import { resolveMarketplaceActivation } from "../../../src/application/marketplace-activation.ts";
import { resolvePracticeAreaOverview } from "../../../src/application/practice-areas.ts";
import {
  ATTORNEY_STANDING_LABELS,
  resolveAccountStanding,
  signInPathTo,
  type AttorneyStanding,
} from "../../../src/application/workspace-routing.ts";
import { ACCOUNT_STANDING_WITH_REQUESTS } from "../../../src/infrastructure/identity/account-standing-source.ts";
import { OFFER_SOURCES } from "../../../src/infrastructure/offers/consultation-offer-adapter.ts";
import { ATTORNEY_PHOTO_SOURCES } from "../../../src/infrastructure/professional/attorney-photo-adapter.ts";
import { ATTORNEY_PROFESSIONAL_SOURCES } from "../../../src/infrastructure/professional/attorney-professional-adapter.ts";
import { PRACTICE_AREA_SOURCES } from "../../../src/infrastructure/professional/practice-area-adapter.ts";
import { ACTIVATION_SOURCES } from "../../../src/infrastructure/professional/marketplace-activation-adapter.ts";
import { ATTORNEY_SCHEDULE_SOURCES } from "../../../src/infrastructure/scheduling/attorney-schedule-adapter.ts";
import { checklistFromReads } from "../../../src/presentation/activation-facts.ts";
import { GettingStarted } from "../../../src/presentation/getting-started.tsx";
import { ApplicantFrame } from "../../../src/presentation/applicant-frame.tsx";
import { AttorneyGate } from "../../../src/presentation/attorney-workspace.tsx";
import {
  Alert,
  AppLink,
  ButtonLink,
  Cluster,
  Text,
} from "../../../src/presentation/design-system.tsx";
import { LocalTime } from "../../../src/presentation/local-time.tsx";
import {
  areaShownText,
  MEMBERSHIP_LABELS,
} from "../../../src/presentation/practice-area-labels.ts";
import { attorneyTwoStepState } from "../../account/gate.ts";
import { GoLiveForm, PauseListingForm } from "../activation-form.tsx";

export type Stage =
  "in-progress" | "more-information" | "under-review" | "approved";

const SUBTITLES: Readonly<Record<Stage, string>> = Object.freeze({
  "in-progress": "Finish your application to send it to Rosuno.",
  "more-information":
    "Rosuno needs a little more from you before it can finish the review.",
  "under-review":
    "Your application is with Rosuno. We’ll email you the moment there’s a decision. Meanwhile, set up your account so you can start right away.",
  approved:
    "You’re approved. Finish setting up, then go live when you’re ready.",
});

export function Gate({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <AttorneyGate titleId="attorney-application-status-title" title={title}>
      {children}
    </AttorneyGate>
  );
}

export function ReturnHome() {
  return (
    <ButtonLink variant="tertiary" href="/">
      Return to the home page
    </ButtonLink>
  );
}

// DEV-001 release 6 (DEC-20261201-MFA-ACTIVATION): the two-step sign-in
// setup, returning here once it is done.
type TwoStepState = "on" | "off" | "unknown";

type StatusReads = {
  readonly setup: Awaited<ReturnType<typeof resolveProfessionalSetup>>;
  readonly areas: Awaited<ReturnType<typeof resolvePracticeAreaOverview>>;
  readonly history: Awaited<ReturnType<typeof resolveApplicationHistory>>;
  readonly offers: Awaited<ReturnType<typeof resolveAttorneyOffers>> | null;
  readonly schedule: Awaited<ReturnType<typeof resolveAttorneySchedule>> | null;
  // DEV-001 release 4: the listing readiness (each licence's own live
  // verification state).
  readonly readiness: Awaited<ReturnType<typeof resolveListingReadiness>>;
  // DEV-001 pass 16b: the attorney's own photo, or null when the
  // professional setup could not be read.
  readonly photo: Awaited<ReturnType<typeof resolveOwnPhoto>> | null;
  // DEV-001 release 6 (pass 18a): the marketplace activation read.
  readonly activation: Awaited<ReturnType<typeof resolveMarketplaceActivation>>;
  // DEV-001: what the attorney offers (null when it cannot be read).
  readonly offering: Awaited<ReturnType<typeof resolveOfferingMode>>;
};

// The status cards' own reads, each deciding access again: the
// professional setup, the practice areas and the application history, and
// once approved the attorney's own offers and schedule. DEV-001 release 4:
// and the listing readiness.
export async function statusReadsOf(stage: Stage): Promise<StatusReads> {
  const [setup, areas, history, readiness] = await Promise.all([
    resolveProfessionalSetup(ATTORNEY_PROFESSIONAL_SOURCES),
    resolvePracticeAreaOverview(PRACTICE_AREA_SOURCES),
    resolveApplicationHistory(ATTORNEY_PROFESSIONAL_SOURCES),
    resolveListingReadiness(ATTORNEY_PROFESSIONAL_SOURCES),
  ]);
  // DEV-001 pass 15c: the schedule at every stage (an applicant may set
  // weekly hours and time off). DEV-001 release 5: and the offers.
  // DEV-001 release 6 (pass 18a): the photo at every stage, and the
  // marketplace activation read, for the checklist.
  const [offers, schedule, photo, activation, offering] = await Promise.all([
    resolveAttorneyOffers(OFFER_SOURCES),
    resolveAttorneySchedule(ATTORNEY_SCHEDULE_SOURCES),
    setup.status === "ready"
      ? resolveOwnPhoto(ATTORNEY_PHOTO_SOURCES, setup.attorneyId)
      : Promise.resolve(null),
    resolveMarketplaceActivation(ACTIVATION_SOURCES),
    resolveOfferingMode(ATTORNEY_SCHEDULE_SOURCES),
  ]);
  void stage;
  return {
    setup,
    areas,
    history,
    offers,
    schedule,
    readiness,
    photo,
    activation,
    offering,
  };
}

export function StatusPage({
  stage,
  requests,
  reads,
  twoStep,
}: {
  readonly twoStep: TwoStepState;
  readonly stage: Stage;
  readonly requests: readonly {
    readonly requestedAt: string;
    readonly message: string;
  }[];
  readonly reads: StatusReads;
}) {
  const approved = stage === "approved";
  const submitted = stage === "under-review" || approved;
  const { setup, areas, offers, schedule, readiness } = reads;
  // DEV-001 release 5 (pass 16e; hosted E2E D5): weekly hours, not a
  // date's extra hours.
  const hoursDone =
    schedule !== null &&
    schedule.status === "ready" &&
    hasWeeklyHours(schedule.rules);
  const ready = setup.status === "ready" ? setup : null;
  const drafts =
    areas.status === "ready"
      ? areas.requests.filter(
          (r) => r.origin === "application" && r.state === "draft",
        )
      : [];
  const checklist = checklistFromReads({
    stage:
      stage === "in-progress"
        ? "draft"
        : stage === "more-information"
          ? "information-required"
          : stage === "under-review"
            ? "under-review"
            : "approved",
    setup,
    rows: readiness.status === "ready" ? readiness.rows : null,
    areas,
    offers,
    hours: schedule === null || schedule.status !== "ready" ? null : hoursDone,
    offering: reads.offering ?? "both",
    photo: reads.photo,
    twoStep,
    activation: reads.activation,
    informationItems:
      stage === "more-information"
        ? informationItemsOf(
            requests,
            (ready?.licenses ?? []).map((l) => ({
              id: l.id,
              jurisdiction: l.jurisdiction,
            })),
            (ready?.insurance ?? []).map((r) => ({
              id: r.id,
              jurisdiction: r.jurisdiction,
            })),
          )
        : [],
    configuredPending: drafts.filter((draft) => !draft.complete).length,
  });
  return (
    <ApplicantFrame
      title={ATTORNEY_STANDING_LABELS[stage]}
      titleId="attorney-application-status-title"
      area={approved ? null : "status"}
      nav={!approved}
      lead={<p className="body muted">{SUBTITLES[stage]}</p>}
      bare
    >
      <GettingStarted
        checklist={checklist}
        {...(stage === "more-information"
          ? { title: "What Rosuno needs", onlyKeys: "ask-" }
          : {})}
        control={
          stage === "more-information" ? (
            <div className="gs-ask">
              {requests.map((request) => (
                <blockquote
                  key={`${request.requestedAt}-${request.message}`}
                  className="gs-msg"
                >
                  {request.message}
                  <cite>
                    <LocalTime at={request.requestedAt} style="date" />
                  </cite>
                </blockquote>
              ))}
              <ButtonLink
                variant="primary"
                href="/attorney/professional?section=review"
              >
                Review and resubmit
              </ButtonLink>
            </div>
          ) : checklist.canGoLive ? (
            <GoLiveForm again={checklist.state === "paused"} />
          ) : checklist.canPause ? (
            <PauseListingForm />
          ) : null
        }
      />
      <p className="gs-foot">
        <AppLink className="link" href="/attorney/professional">
          {approved
            ? "Your profile and application"
            : submitted
              ? "View your submitted application"
              : "Continue your application"}
        </AppLink>
        {approved ? (
          <ButtonLink variant="primary" href="/attorney/dashboard">
            Open attorney workspace
          </ButtonLink>
        ) : null}
      </p>
    </ApplicantFrame>
  );
}

const ADMITTED: readonly AttorneyStanding[] = Object.freeze([
  "in-progress",
  "more-information",
  "under-review",
  "approved",
]);

export function isAdmitted(standing: AttorneyStanding): standing is Stage {
  return ADMITTED.includes(standing);
}

export async function applicantHome(): Promise<ReactNode> {
  const standing = await resolveAccountStanding(ACCOUNT_STANDING_WITH_REQUESTS);
  if (standing.status === "sign-in-required") {
    return (
      <Gate title="Sign in to continue">
        <Text tone="muted">
          Your attorney application is available only to its signed-in account.
        </Text>
        <Cluster>
          <ButtonLink
            variant="primary"
            href={signInPathTo("/attorney/application")}
          >
            Sign in
          </ButtonLink>
          <ReturnHome />
        </Cluster>
      </Gate>
    );
  }
  if (standing.status !== "ready" || standing.accountState !== "active") {
    return (
      <Gate title="Application status unavailable">
        <Alert tone="error" title="The status could not be shown" role="alert">
          Your application status could not be shown right now. Please try again
          later.
        </Alert>
        <Cluster>
          <ReturnHome />
        </Cluster>
      </Gate>
    );
  }
  if (standing.attorney === null) {
    return (
      <Gate title="No attorney application yet">
        <Text tone="muted">
          This account has not started an attorney application. You can start
          one with this account; starting it grants nothing by itself.
        </Text>
        <Cluster>
          <ButtonLink variant="primary" href="/attorney/apply">
            Start an attorney application
          </ButtonLink>
          {standing.client ? (
            <ButtonLink variant="secondary" href="/client">
              Client workspace
            </ButtonLink>
          ) : null}
        </Cluster>
      </Gate>
    );
  }
  if (isAdmitted(standing.attorney)) {
    return (
      <StatusPage
        stage={standing.attorney}
        requests={standing.informationRequests}
        reads={await statusReadsOf(standing.attorney)}
        twoStep={await attorneyTwoStepState()}
      />
    );
  }
  // DEV-001 release 5: a declined application (the review's decline).
  if (
    standing.attorney === "removed" &&
    standing.decline !== undefined &&
    standing.decline !== null
  ) {
    return (
      <Gate title="Application not approved">
        <Alert
          tone="warning"
          title="Your application wasn't approved"
          role="status"
        >
          <p>
            {"Rosuno's review team decided on "}
            <LocalTime at={standing.decline.decidedAt} style="date" />
            {". Their message:"}
          </p>
          <p className="rz-ap-decline">{standing.decline.message}</p>
          <p>
            The attorney workspace is no longer available to this account. Any
            other access the account has is unchanged. For questions about this
            decision, contact Rosuno support.
          </p>
        </Alert>
        <Cluster>
          <ButtonLink variant="primary" href="/contact">
            Contact support
          </ButtonLink>
          <ButtonLink variant="secondary" href="/help">
            Help
          </ButtonLink>
          {standing.client ? (
            <ButtonLink variant="secondary" href="/client">
              Client workspace
            </ButtonLink>
          ) : null}
          <ReturnHome />
        </Cluster>
      </Gate>
    );
  }
  return (
    <Gate title={ATTORNEY_STANDING_LABELS[standing.attorney]}>
      <Alert
        tone="warning"
        title={
          standing.attorney === "suspended"
            ? "Your attorney profile is suspended"
            : "Your attorney profile has been removed"
        }
        role="status"
      >
        {standing.attorney === "suspended"
          ? "While it is suspended you can't use the attorney workspace or take requests. "
          : "The attorney workspace is no longer available to this account. "}
        Any other access the account has is unchanged.
      </Alert>
      <Cluster>
        <ButtonLink variant="secondary" href="/help">
          Help
        </ButtonLink>
        {standing.client ? (
          <ButtonLink variant="secondary" href="/client">
            Client workspace
          </ButtonLink>
        ) : null}
        <ReturnHome />
      </Cluster>
    </Gate>
  );
}
