// DEV-001 (platform design standard): the attorney dashboard is the one home
// of an attorney whose application is with Rosuno. There is no separate
// onboarding page: submitting lands on the dashboard, which shows the
// application status and the getting-started list and reads nothing of the
// work sections for an applicant.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("AH-1. the dashboard answers an applicant itself, before any work section is read", () => {
  const page = read("app/attorney/dashboard/page.tsx");
  const applicant = page.indexOf("return applicantHome();");
  assert.ok(applicant > 0);
  for (const work of [
    "resolveAttorneyDashboard(",
    "resolveAttorneyActivity(",
    "resolveAttorneyTimeChanges(",
    "resolveTimingViews(",
  ]) {
    assert.ok(page.indexOf(work) > applicant, work);
  }
  assert.ok(page.includes('standing.attorney === "under-review"'));
  assert.ok(page.includes('standing.attorney === "more-information"'));
  // It no longer sends a submitted applicant away.
  assert.equal(
    page.includes('activity.status === "not-approved") {\n    redirect'),
    false,
  );
});

test("AH-2. the application page has no content of its own for an applicant: it continues to the dashboard", () => {
  const page = read("app/attorney/application/page.tsx");
  for (const stage of ["under-review", "more-information", "approved"]) {
    assert.ok(page.includes(`"${stage}"`), stage);
  }
  assert.ok(page.includes('redirect("/attorney/dashboard")'));
  assert.ok(page.includes('redirect("/attorney/professional")'));
});

test("AH-3. sending the application lands on the dashboard", () => {
  for (const file of [
    "app/attorney/professional/forms.tsx",
    "app/attorney/professional/apply/flow.tsx",
  ]) {
    const code = read(file);
    assert.ok(code.includes('router.push("/attorney/dashboard")'), file);
    assert.equal(code.includes('router.push("/attorney/application")'), false);
  }
});
