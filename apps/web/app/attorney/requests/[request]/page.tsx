// One Request offered to the attorney, and the decision on it (MVP-001 S8;
// MBS section 13 "accept/decline action" and "attorney-facing
// request/acceptance UI"; DM section 9).
//
// Rendered on the server for every request and never indexed. The step-up
// gate comes first (MVP-001 S2); then the trusted session and the trusted
// attorney principal source decide access through the unchanged Security
// Shell. The route segment only names which of the attorney's own Requests to
// show; another attorney's, an unknown and a malformed id get the same
// not-found page. The page shows the state the database reports (expired as
// soon as the server reports a deadline passed, even before the expiry is
// recorded: the browser never decides it), the consultation asked for, how
// soon, the held time, the attorney-side price and platform fee, the server
// deadlines in UTC and, after acceptance, the consultation's state and time
// (MVP-001 S9: with one link to the consultation's own page, which decides
// its own access).
// While the Request awaits the attorney and is not past its deadline, the
// accept and decline forms are offered; the database decides again, with
// fresh evaluations, at the moment of the decision. Nothing of the client,
// their message or their Intake is shown (Packet section 3: counsel gate).
//
// DEV-001: the owner's UI/UX design (UIUX-HANDOFF-P2 build_p8, the attorney
// workspace request details): the workspace frame around the design's
// request panel (status, the consultation asked for, the deadline or held
// time, the facts, the counsel-gated client section and the decision). A
// visitor the page does not admit sees the design's signed-out panel.
//
// DEV-001 (journey fixes): the page refreshes itself while the Request can
// still be decided or its Consultation is being set up, and after a decision
// (the decision refreshes this page too) it shows the Consultation's own
// link at once: "Start and join" for Talk Now, "Open consultation" for a
// scheduled time. Times are also shown in the viewer's own time zone.
//
// DEV-001 pass 11 (PASS3 A-REQ-4; Attorney.dc.html "Your day"): for a
// scheduled Request, the attorney's own calendar on the held time's day (in
// the zone the schedule is shown in), from the existing calendar read of the
// week view (resolveScheduleZone and resolveScheduleWeek, each deciding
// access again), read after the Request: availability, time off, holds and
// bookings, with the zone named. Nothing of anyone else is shown.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";

import {
  resolveAttorneyCounterpartZone,
  resolveAttorneyRequest,
} from "../../../../src/application/attorney-requests.ts";
import {
  resolveScheduleZone,
  type CalendarEntry,
} from "../../../../src/application/attorney-schedule.ts";
import { resolveScheduleWeek } from "../../../../src/application/participant-workspaces.ts";
import {
  zonedClockText,
  zonedDateOf,
  zoneShortName,
} from "../../../../src/application/zone-clock.ts";
import { attorneyConsultationPathFor } from "../../../../src/application/consultations.ts";
import { ATTORNEY_CONSULTATION_SOURCES } from "../../../../src/infrastructure/consultations/consultation-adapter.ts";
import { logRequestEvent } from "../../../../src/infrastructure/observability/request-log.ts";
import { ATTORNEY_REQUEST_SOURCES } from "../../../../src/infrastructure/requests/attorney-request-adapter.ts";
import { ATTORNEY_SCHEDULE_SOURCES } from "../../../../src/infrastructure/scheduling/attorney-schedule-adapter.ts";
import { ENTRY_LABELS } from "../../../../src/presentation/schedule-labels.ts";
import {
  ACCEPTED_NOTE,
  ATTORNEY_REQUEST_PATH_LABELS,
  ATTORNEY_REQUEST_STATE_LABELS,
  CONSULTATION_PENDING_NOTE,
  CONSULTATION_STATE_LABELS,
  DECIDE_BY_NOTE,
  DETAIL_NOTE,
  durationText,
  EXPIRED_REQUEST_NOTE,
  modalityText,
  moneyText,
  respondByOf,
  utcText,
} from "../../../../src/presentation/attorney-request-labels.ts";
import {
  AttorneyGate,
  AttorneyWorkspace,
  Facts,
  ModalityTile,
  Pill,
} from "../../../../src/presentation/attorney-workspace.tsx";
import {
  Alert,
  ButtonLink,
  Cluster,
  Text,
} from "../../../../src/presentation/design-system.tsx";
import {
  Countdown,
  ServerCountdown,
} from "../../../../src/presentation/countdown.tsx";
import { LiveRefresh } from "../../../../src/presentation/live-refresh.tsx";
import { CounterpartTime } from "../../../../src/presentation/dual-zone.tsx";
import { LocalTime } from "../../../../src/presentation/local-time.tsx";
import { requireSteppedUp } from "../../../account/gate.ts";
import { RequestDetailView } from "./detail-view.tsx";
import { ClientMaterials } from "./materials-panel.tsx";

export const metadata: Metadata = {
  title: "Request",
  robots: { index: false, follow: false },
};

function GateFrame({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <AttorneyGate titleId="attorney-request-title" title={title}>
      {children}
    </AttorneyGate>
  );
}

const BACK = (
  <Cluster>
    <ButtonLink variant="tertiary" href="/attorney/requests">
      All requests
    </ButtonLink>
  </Cluster>
);

export default async function AttorneyRequestPage({
  params,
}: {
  readonly params: Promise<{ readonly request: string }>;
}) {
  // Access belongs to each request on the server; never prerender or cache it.
  await connection();
  await requireSteppedUp("attorney", "/attorney/requests/[request]", params);
  const { request } = await params;
  const view = await resolveAttorneyRequest(ATTORNEY_REQUEST_SOURCES, request);
  if (view.status === "not-found") {
    notFound();
  }
  if (view.status === "sign-in-required") {
    return (
      <GateFrame title="Sign in to continue">
        <Text tone="muted">
          Requests are available only to a signed-in account with attorney
          access.
        </Text>
        <Cluster>
          <ButtonLink
            variant="primary"
            href={`/sign-in?continuation=%2Fattorney%2Frequests%2F${encodeURIComponent(request)}`}
          >
            Sign in
          </ButtonLink>
        </Cluster>
      </GateFrame>
    );
  }
  if (view.status === "denied") {
    return (
      <GateFrame title="Request not available">
        <Alert tone="warning" title="No requests access" role="status">
          This account does not have access to attorney requests.
        </Alert>
      </GateFrame>
    );
  }
  if (view.status !== "ready") {
    await logRequestEvent("warn", "attorney_decision.view_unavailable", {
      route: "/attorney/requests/[request]",
      outcome: view.status,
    });
    return (
      <GateFrame title="Request unavailable">
        <Alert tone="error" title="Something went wrong" role="alert">
          This request could not be shown right now. Please try again later.
        </Alert>
        {BACK}
      </GateFrame>
    );
  }
  return (
    <AttorneyWorkspace
      section="requests"
      titleId="attorney-request-title"
      title="Request"
      width="medium"
    >
      {BACK}
      <RequestDetailView view={view} />
    </AttorneyWorkspace>
  );
}
