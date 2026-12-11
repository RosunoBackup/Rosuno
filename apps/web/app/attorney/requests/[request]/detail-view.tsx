// The request detail pane (the design's request panel): shared by the
// request's own page and the Requests page's detail column. It only shows
// a request the attorney's own read already returned.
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
import { DecisionPanel } from "./forms.tsx";
import { ClientMaterials } from "./materials-panel.tsx";

// DEV-001 pass 11 (A-REQ-4): the design's calendar semantics per entry kind.
const DAY_BARS = Object.freeze({
  window: "w-tlb sem-open",
  blackout: "w-tlb sem-off",
  hold: "w-tlb sem-hold",
  booking: "w-tlb sem-conf",
  consultation: "w-tlb sem-live",
  preparation: "w-tlb sem-prep",
  recovery: "w-tlb sem-rec",
  // DEV-001 release 6 staging fixes (P3): a time change's held new time.
  time_change: "w-tlb sem-hold",
} as const);

const DAY_LABEL = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
});

// The attorney's own calendar on the local day of a held time, in the zone
// the schedule is shown in; null when it cannot be read.
async function yourDayOf(slotStart: string): Promise<{
  readonly date: string;
  readonly zone: string;
  readonly entries: readonly CalendarEntry[];
} | null> {
  const zone = (await resolveScheduleZone(ATTORNEY_SCHEDULE_SOURCES)) ?? "UTC";
  const date = zonedDateOf(Date.parse(slotStart), zone);
  if (date === null) {
    return null;
  }
  const week = await resolveScheduleWeek(ATTORNEY_SCHEDULE_SOURCES, date, zone);
  if (week.status !== "ready" || week.days[0]?.date !== date) {
    return null;
  }
  return { date, zone, entries: week.days[0].entries };
}

export type ReadyAttorneyRequest = Extract<
  Awaited<ReturnType<typeof resolveAttorneyRequest>>,
  { readonly status: "ready" }
>;

export async function RequestDetailView({
  view,
  embedded = false,
}: {
  readonly view: ReadyAttorneyRequest;
  // Inside the Requests page's own detail column (no second box).
  readonly embedded?: boolean;
}) {
  const record = view.request;
  const state = ATTORNEY_REQUEST_STATE_LABELS[view.displayState];
  const instant = record.path === "instant";
  const respondBy = respondByOf(record.decideBy, record.slotStart);
  // DEV-001 pass 11 (A-REQ-4): the held time's day in the attorney's own
  // calendar.
  const day =
    record.path === "scheduled" && record.slotStart !== null
      ? await yourDayOf(record.slotStart)
      : null;
  // DEV-001 release 6 staging fixes (P4, 4.6; the client's stored display
  // zone): the client's zone for the "{time} for the client" line (null:
  // the attorney's time alone).
  const clientZone =
    record.slotStart === null
      ? null
      : await resolveAttorneyCounterpartZone(
          ATTORNEY_REQUEST_SOURCES,
          record.id,
        );
  // DEV-001 pass 3 (T0-1): the server's clock reading for the countdowns.
  const serverNow = ATTORNEY_CONSULTATION_SOURCES.clock();
  return (
    <>
      <LiveRefresh
        seconds={10}
        active={
          view.decidable ||
          (record.state === "accepted" && record.consultationId === null)
        }
      />
      <section
        className={embedded ? undefined : "w-box w-rdet"}
        aria-label="Request details"
      >
        <div className="w-rqd">
          <div className="row between l-g8">
            <span className="row l-g6">
              <Pill tone={state.tone}>{state.label}</Pill>
              <span className={instant ? "kind urgent" : "kind scheduled"}>
                {instant ? "Talk Now" : "Scheduled"}
              </span>
            </span>
          </div>
          <div className="row w-rqhead">
            <ModalityTile modality={record.modality} urgent={instant} large />
            <div className="col grow l-g1-minw0">
              <h2 className="w-rqn">{`${modalityText(record.modality)}, ${durationText(record.durationMinutes)}`}</h2>
              <p className="sm muted">
                {ATTORNEY_REQUEST_PATH_LABELS[record.path]}
              </p>
            </div>
          </div>
          {view.decidable && respondBy !== null ? (
            instant ? (
              <div className="w-cd">
                <div className="col grow l-g2">
                  <span className="sm b aw-urgent">
                    Respond by <LocalTime at={respondBy} style="time" /> (
                    <Countdown
                      until={respondBy}
                      fallback={utcText(respondBy)}
                      ended="time is up"
                      serverNow={serverNow}
                    />
                    )
                  </span>
                  <span className="xs muted">
                    Rosuno’s server decides when this request expires.
                  </span>
                </div>
              </div>
            ) : (
              <div className="w-hold">
                <span className="col grow l-g1">
                  {/* DEV-001 pass 3 (N-A5, section 1.2): the held time and
                      its countdown on the server's clock. */}
                  {/* DEV-001 release 6 staging fixes (CORRECTIONS-SPEC
                      item 8): the attorney's own deadline. */}
                  <span className="sm b">
                    Respond by <LocalTime at={respondBy} style="day-time" /> ·
                    not booked until you accept
                  </span>
                  <span className="xs">
                    <ServerCountdown
                      deadline={respondBy}
                      serverNow={serverNow}
                      fallback={utcText(respondBy)}
                    />{" "}
                    left to respond. Not booked until you accept.
                  </span>
                </span>
              </div>
            )
          ) : null}
          {view.displayState === "expired" ? (
            <p className="w-note warn">{EXPIRED_REQUEST_NOTE}</p>
          ) : null}
          <Facts
            items={[
              [
                "Consultation",
                `${modalityText(record.modality)}, ${durationText(record.durationMinutes)}`,
              ],
              ["How soon", ATTORNEY_REQUEST_PATH_LABELS[record.path]],
              [
                "Your price",
                moneyText(record.listedPriceMinor, record.currency),
              ],
              [
                "Platform fee",
                moneyText(record.platformFeeMinor, record.currency),
              ],
            ]}
          />
          <Facts
            items={[
              ...(record.slotStart === null || record.slotEnd === null
                ? []
                : ([
                    [
                      "Time",
                      <span key="time">
                        <LocalTime at={record.slotStart} style="day-time" />
                        {" to "}
                        <LocalTime at={record.slotEnd} style="time" />
                        <CounterpartTime
                          at={record.slotStart}
                          otherZone={clientZone}
                          otherName="the client"
                        />
                      </span>,
                    ],
                  ] as const)),
              [
                "Requested",
                <LocalTime
                  key="requested"
                  at={record.createdAt}
                  style="day-time"
                />,
              ],
              ...(record.decideBy === null
                ? []
                : ([
                    [
                      "Decide by",
                      <LocalTime
                        key="decide-by"
                        at={record.decideBy}
                        style="day-time"
                      />,
                    ],
                  ] as const)),
              ...(record.decidedAt === null
                ? []
                : ([
                    [
                      "Decided",
                      <LocalTime
                        key="decided"
                        at={record.decidedAt}
                        style="day-time"
                      />,
                    ],
                  ] as const)),
            ]}
          />
          {day === null ? null : (
            <details className="aw-yourday">
              <summary className="w-disc">
                {`Your day · ${DAY_LABEL.format(new Date(`${day.date}T00:00:00Z`))}`}
              </summary>
              {day.entries.length === 0 ? (
                <p className="xs subtle">Nothing else on this day.</p>
              ) : (
                <div className="w-ag">
                  {day.entries.map((entry) => (
                    <div
                      className="w-agr"
                      key={`${entry.kind}-${entry.id}-${entry.startsAt}`}
                    >
                      <span className="xs num muted">{`${zonedClockText(entry.startsAt, day.zone)}–${zonedClockText(entry.endsAt, day.zone)}`}</span>
                      <i
                        className={DAY_BARS[entry.kind]}
                        aria-hidden="true"
                      ></i>
                      <span className="sm b ell">
                        {ENTRY_LABELS[entry.kind]}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="xs subtle">
                {`Times in ${day.zone} (${zoneShortName(day.zone, Date.parse(`${day.date}T12:00:00Z`))}).`}
              </p>
            </details>
          )}
          <div className="w-priv">
            <p className="lbl">From the client</p>
            {record.state === "accepted" ||
            record.state === "awaiting_attorney" ? (
              <ClientMaterials requestId={record.id} />
            ) : (
              <p className="sm muted aw-priv-note">{DETAIL_NOTE}</p>
            )}
          </div>
          {record.state === "accepted" ? (
            record.consultationState === null ? (
              <p className="w-note info">{CONSULTATION_PENDING_NOTE}</p>
            ) : (
              <>
                <p className="w-note info">{ACCEPTED_NOTE}</p>
                <Facts
                  items={[
                    [
                      "Status",
                      CONSULTATION_STATE_LABELS[record.consultationState],
                    ],
                    ...(record.bookingStart === null ||
                    record.bookingEnd === null
                      ? []
                      : ([
                          [
                            "Time",
                            <span key="time">
                              <LocalTime
                                at={record.bookingStart}
                                style="day-time"
                              />
                              {" to "}
                              <LocalTime at={record.bookingEnd} style="time" />
                            </span>,
                          ],
                        ] as const)),
                  ]}
                />
                {record.consultationId === null ? null : (
                  <div className="w-acts">
                    <ButtonLink
                      variant="primary"
                      href={attorneyConsultationPathFor(record.consultationId)}
                    >
                      {instant ? "Start and join" : "Open consultation"}
                    </ButtonLink>
                  </div>
                )}
              </>
            )
          ) : null}
          <DecisionPanel requestId={record.id} decidable={view.decidable} />
          <p className="xs subtle">{DECIDE_BY_NOTE}</p>
        </div>
      </section>
    </>
  );
}
