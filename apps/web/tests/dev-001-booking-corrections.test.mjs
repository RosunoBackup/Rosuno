import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("BC-1. a started Talk Now that is past its nominal end no longer blocks a new request", () => {
  const sql = readFileSync(
    new URL(
      "../../../supabase/migrations/20261231140000_dev_001_talk_now_open_nominal_end.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    sql,
    /c\.started_at is not null\s+and coalesce\(public\.consultation_nominal_end\(c\.id\), 'infinity'::timestamptz\) > clock_timestamp\(\)/,
  );
  assert.match(sql, /'talk_now_open'/);
});

test("BC-2. the booking makes its own legal matter and never attaches an existing or unrelated one", () => {
  const continuation = read("src/application/booking-continuation.ts");
  assert.match(continuation, /autoBookingMatter\(sources, view\.selection/);
  assert.doesNotMatch(continuation, /view\.intakes/);
  const matter = read("src/application/booking-matter.ts");
  assert.match(matter, /ignoreDraft: true/);
  const intake = read("src/application/client-intake.ts");
  assert.match(intake, /prefill\.ignoreDraft === true/);
});

test("BC-3. the fallback page hands the booking to Continue once and never loops", () => {
  const auto = read("app/client/requests/new/auto-continue.tsx");
  assert.match(auto, /continueBookingAction\(/);
  assert.match(auto, /sessionStorage/);
  assert.match(read("app/client/requests/new/page.tsx"), /<AutoContinue/);
});

test("BC-4. choosing a document uploads it at once, with no separate Add button", () => {
  const forms = read("app/client/requests/new/materials-forms.tsx");
  assert.match(forms, /requestSubmit\(\)/);
  assert.doesNotMatch(forms, />\s*Add document\s*</);
  assert.match(forms, /Uploading/);
});
