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

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { resolveAccountStanding } from "../../../src/application/workspace-routing.ts";
import { ACCOUNT_STANDING_WITH_REQUESTS } from "../../../src/infrastructure/identity/account-standing-source.ts";
import { requireSteppedUp } from "../../account/gate.ts";
import { applicantHome } from "./status-page.tsx";

export const metadata: Metadata = {
  title: "Attorney application status",
  robots: { index: false, follow: false },
};

export default async function AttorneyApplicationStatusPage() {
  // The standing belongs to each request on the server; never prerender or
  // cache it.
  await connection();
  await requireSteppedUp("attorney", "/attorney/application");
  // The Overview of an attorney whose application is being prepared, is with
  // Rosuno or is approved is the attorney dashboard: there is no separate
  // onboarding page. This page answers only for the accounts the dashboard
  // does not (none yet, suspended, declined or removed).
  const standing = await resolveAccountStanding(ACCOUNT_STANDING_WITH_REQUESTS);
  if (standing.status === "ready" && standing.accountState === "active") {
    if (standing.attorney === "in-progress") {
      redirect("/attorney/professional");
    }
    if (
      standing.attorney === "under-review" ||
      standing.attorney === "more-information" ||
      standing.attorney === "approved"
    ) {
      redirect("/attorney/dashboard");
    }
  }
  return applicantHome();
}
