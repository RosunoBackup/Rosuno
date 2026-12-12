// The application review desk (DEV-001, platform design standard).
//
// One page, in the order a reviewer works: who applied, each credential
// beside its check, the practice areas, the identity documents, and the
// three decisions. It draws what the page's own reads already hold and uses
// the same actions as the full record, which stays one link away for
// histories and the advanced controls. The source type, time of a check and
// reviewer are recorded for the reviewer, and eligibility is worked out by
// the system; nothing here asks for either.

import type { ReactNode } from "react";

import { reviewActionsOf } from "../../../src/application/staff-practice-areas.ts";
import type { StaffReviewView } from "../../../src/application/staff-verification.ts";
import { AppLink } from "../../../src/presentation/design-system.tsx";
import { LocalTime } from "../../../src/presentation/local-time.tsx";
import {
  areaNameOf,
  informationAsksOf,
  queueStatusOf,
} from "../../../src/presentation/staff-review-labels.ts";
import { StaffBody } from "../../../src/presentation/staff-workspace.tsx";
import { QuickVerify, Reveal } from "./desk-forms.tsx";
import {
  DeclineDecision,
  InformationRequestForm,
  StageDecision,
} from "./forms.tsx";
import { IdentityFileButton, IdentityReviewForm } from "./identity-forms.tsx";
import { ReviewForm } from "./practice-areas/forms.tsx";
import type { ApplicationRecordData } from "./record.tsx";

type ReadyReview = Extract<StaffReviewView, { readonly status: "ready" }>;

function Row({
  title,
  detail,
  aside,
  children,
}: {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly aside?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <li className="dk-row">
      <div className="dk-row-head">
        <div className="dk-row-text">
          <span className="dk-row-title">{title}</span>
          {detail === undefined ? null : (
            <span className="dk-row-detail">{detail}</span>
          )}
        </div>
        {aside === undefined ? null : (
          <div className="dk-row-aside">{aside}</div>
        )}
      </div>
      {children === undefined ? null : (
        <div className="dk-row-body">{children}</div>
      )}
    </li>
  );
}

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="dk-section" aria-label={title}>
      <h2 className="dk-h2">{title}</h2>
      {children}
    </section>
  );
}

export function ReviewDesk({
  view,
  data,
  fullHref,
  backHref,
}: {
  readonly view: ReadyReview;
  readonly data: ApplicationRecordData;
  readonly fullHref: string;
  readonly backHref: string;
}) {
  const profile = view.profile;
  const account = view.account ?? null;
  const live = view.records.filter(
    (record) => record.withdrawal === undefined || record.withdrawal === null,
  );
  const licences = live.filter((record) => record.kind === "license");
  const policies = live.filter((record) => record.kind === "insurance");
  const areas = live.filter(
    (record) => record.kind === "practice_area_authorisation",
  );
  const status =
    profile === null
      ? null
      : queueStatusOf(
          profile.stage,
          view.submission?.returned === true,
          view.submission?.submittedAt ?? null,
        );
  const statusesOf = (jurisdictionId: string | null) =>
    view.assessments.find((entry) => entry.jurisdictionId === jurisdictionId)
      ?.licenceStatuses ?? null;
  const decidable = profile?.transitions ?? [];
  const identity = data.identity ?? [];
  const eligibleIn = view.assessments
    .filter((entry) => entry.assessment.result === "eligible")
    .map((entry) => entry.jurisdiction);

  const checkOf = (record: (typeof live)[number]) => {
    const latest = record.evidence[0];
    if (latest === undefined) {
      return null;
    }
    return (
      <span className="dk-check">
        {latest.discrepancy ? "Doesn’t match" : "Verified"}
        {record.status === null ? "" : ` · ${record.status}`}
        {" · "}
        <LocalTime at={latest.retrievedAt} style="date" />
      </span>
    );
  };

  const credentialRow = (record: (typeof live)[number]) => (
    <Row
      key={record.id}
      title={record.title}
      detail={[
        record.jurisdiction,
        ...record.details
          .filter(
            ([label, value]) =>
              !/^not (stated|checked)/i.test(String(value)) &&
              !/status at the source/i.test(String(label)),
          )
          .map(([label, value]) => `${label}: ${value}`),
      ]
        .filter((part) => part !== "")
        .join(" · ")}
      aside={
        record.evidence.length > 0 ? (
          checkOf(record)
        ) : (
          <span className="dk-todo">To verify</span>
        )
      }
    >
      {record.canRecordFinding && record.evidence.length === 0 ? (
        <QuickVerify
          kind={record.kind}
          id={record.id}
          statuses={
            record.kind === "license" ? statusesOf(record.jurisdictionId) : null
          }
          idPrefix={`verify-${record.id}`}
          reference={record.title}
        />
      ) : null}
    </Row>
  );

  return (
    <StaffBody>
      <div className="dk">
        <AppLink className="dk-back" href={backHref}>
          Applications
        </AppLink>
        <header className="dk-head">
          <div>
            <h1 className="dk-name">{profile?.name ?? "Applicant"}</h1>
            <p className="dk-sub">
              {account !== null && account.status === "ready"
                ? `${account.email} · `
                : ""}
              {view.submission?.submittedAt == null ? (
                "Not submitted"
              ) : (
                <>
                  {"Submitted "}
                  <LocalTime at={view.submission.submittedAt} style="date" />
                </>
              )}
            </p>
          </div>
          {status === null ? null : (
            <span className={`dk-pill dk-pill-${status.tone}`}>
              {status.label}
            </span>
          )}
        </header>

        <Section title="Applicant">
          <dl className="dk-facts">
            <div>
              <dt>Name</dt>
              <dd>{profile?.name ?? "Not stated"}</dd>
            </div>
            {profile?.yearsExperience == null ||
            /^not stated/i.test(String(profile.yearsExperience)) ? null : (
              <div>
                <dt>Years in practice</dt>
                <dd>{profile.yearsExperience}</dd>
              </div>
            )}
            {account !== null && account.status === "ready" ? (
              <div>
                <dt>Email</dt>
                <dd>{account.email}</dd>
              </div>
            ) : null}
          </dl>
        </Section>

        {identity.length === 0 ? null : (
          <Section title="Identity">
            <ul className="dk-list">
              {identity.map((item) => (
                <Row
                  key={item.id}
                  title={`${item.jurisdictionName} · ${item.idTypeLabel}`}
                  detail={
                    item.dateOfBirth === null
                      ? undefined
                      : `Born ${item.dateOfBirth}`
                  }
                  aside={
                    item.state === "accepted" ? (
                      <span className="dk-check">Accepted</span>
                    ) : item.state === "information_requested" ? (
                      <span className="dk-todo">Correction asked</span>
                    ) : null
                  }
                >
                  <div className="dk-files">
                    {item.documents.map((d) => (
                      <IdentityFileButton
                        key={d.resourceId}
                        resource={d.resourceId}
                        label={d.side === "front" ? "Front" : "Back"}
                      />
                    ))}
                  </div>
                  {item.state === "submitted" ? (
                    <IdentityReviewForm item={item.id} />
                  ) : null}
                </Row>
              ))}
            </ul>
          </Section>
        )}

        {licences.length === 0 ? null : (
          <Section title="Bar admissions">
            <ul className="dk-list">{licences.map(credentialRow)}</ul>
          </Section>
        )}

        {policies.length === 0 ? null : (
          <Section title="Insurance">
            <ul className="dk-list">{policies.map(credentialRow)}</ul>
          </Section>
        )}

        {areas.length === 0 ? null : (
          <Section title="Practice areas">
            <ul className="dk-list">
              {areas.map((record) => {
                const review = data.areaReviews?.get(record.id) ?? null;
                const request =
                  review === null
                    ? null
                    : (review.openRequest ??
                      review.requests.find((r) => r.state !== "draft") ??
                      null);
                const names = new Map(
                  (review?.subcategories ?? []).map((sub) => [
                    sub.id,
                    sub.name,
                  ]),
                );
                const specializations =
                  request === null
                    ? []
                    : request.subcategoryIds.map((id) => names.get(id) ?? "");
                const approvable =
                  review === null || request === null
                    ? []
                    : request.subcategoryIds
                        .map((id) =>
                          review.subcategories.find((sub) => sub.id === id),
                        )
                        .filter(
                          (sub) => sub !== undefined && sub.approvalRequired,
                        )
                        .map((sub) => ({ id: sub!.id, name: sub!.name }));
                const actions =
                  review === null
                    ? []
                    : reviewActionsOf(review.header, review.openRequest).filter(
                        (action) => action !== "start_review",
                      );
                return (
                  <Row
                    key={record.id}
                    title={areaNameOf(record.title)}
                    detail={[record.jurisdiction, ...specializations]
                      .filter((part) => part !== "")
                      .join(" · ")}
                    aside={
                      record.status === "authorised" ? (
                        <span className="dk-check">Approved</span>
                      ) : record.status === "requested" ? null : (
                        <span className="dk-todo">{record.status}</span>
                      )
                    }
                  >
                    {review === null || actions.length === 0 ? null : (
                      <div
                        className="dk-actions"
                        role="group"
                        aria-label={`Decisions on ${areaNameOf(record.title)}`}
                      >
                        {actions.map((action) => (
                          <ReviewForm
                            key={action}
                            lean
                            membership={review.header.authorisationId}
                            request={
                              action === "suspend" ||
                              action === "reinstate" ||
                              action === "revoke"
                                ? null
                                : (review.openRequest?.id ?? null)
                            }
                            action={action}
                            subcategories={
                              action === "approve" ? approvable : undefined
                            }
                          />
                        ))}
                      </div>
                    )}
                  </Row>
                );
              })}
            </ul>
          </Section>
        )}

        {profile === null || decidable.length === 0 ? null : (
          <Section title="Decision">
            {eligibleIn.length === 0 ? null : (
              <p className="dk-note">{`Ready to list in ${eligibleIn.join(", ")} once approved.`}</p>
            )}
            <div className="dk-decide">
              {decidable.includes("approve") ? (
                <StageDecision attorney={view.attorneyId} intent="approve" />
              ) : null}
              {decidable.includes("request_information") ? (
                <Reveal label="Request more information">
                  <InformationRequestForm
                    attorney={view.attorneyId}
                    asks={informationAsksOf(view.records)}
                  />
                </Reveal>
              ) : null}
              {decidable.includes("decline") ? (
                <DeclineDecision attorney={view.attorneyId} />
              ) : null}
              {decidable.includes("suspend") ? (
                <StageDecision attorney={view.attorneyId} intent="suspend" />
              ) : null}
            </div>
          </Section>
        )}

        <p className="dk-foot">
          <AppLink className="link" href={fullHref}>
            Full record, history and advanced controls
          </AppLink>
        </p>
      </div>
    </StaffBody>
  );
}
