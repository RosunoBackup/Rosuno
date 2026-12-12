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
  // Only at the daily limit on new matters is the newest matching one used.
  assert.match(continuation, /auto === "rate-limited"/);
  assert.equal((continuation.match(/view\.intakes/g) ?? []).length, 1);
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

test("BC-5. the payment form is embedded in the Review only when a publishable key is configured; otherwise the hosted page is used as before", () => {
  const provider = read("src/infrastructure/payments/stripe-provider.ts");
  assert.match(provider, /ROSUNO_STRIPE_PUBLISHABLE_KEY/);
  assert.match(provider, /\^pk_test_/);
  assert.match(provider, /ui_mode: "embedded"/);
  assert.match(provider, /success_url:/);
  // Manual capture is unchanged: the card is authorized, never taken, here.
  assert.match(provider, /"payment_intent_data\[capture_method\]": "manual"/);
  const actions = read("app/client/requests/actions.ts");
  assert.match(actions, /next\.status === "embedded"/);
  const form = read("app/client/requests/new/forms.tsx");
  assert.match(form, /<EmbeddedPayment/);
  const config = read("next.config.ts");
  assert.match(config, /source: "\/client\/requests\/:path\*"/);
  assert.match(config, /https:\/\/js\.stripe\.com/);
});

test("BC-6. the Review voice memo saves when the recording stops and shows a waveform and progress", () => {
  const forms = read("app/client/intakes/[intake]/forms.tsx");
  assert.match(forms, /autoSave/);
  assert.match(forms, /createAnalyser/);
  assert.match(forms, /<progress/);
});

test("BC-7. materials open to the addressed attorney while the request waits, and to no one once it is declined, expired or withdrawn", () => {
  const migration = readFileSync(
    new URL(
      "../../../supabase/migrations/20261231150000_dev_001_materials_before_response.sql",
      import.meta.url,
    ),
    "utf8",
  );
  for (const name of [
    "request_materials_open",
    "attorney_request_materials_state",
    "attorney_attest_request_materials",
  ]) {
    assert.match(migration, new RegExp(`function public\\.${name}`, "i"));
  }
  assert.equal(
    (migration.match(/r\.state in \('awaiting_attorney', 'accepted'\)/g) ?? [])
      .length,
    3,
  );
  const detail = readFileSync(
    new URL(
      "../app/attorney/requests/[request]/detail-view.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(detail, /record\.state === "awaiting_attorney"/);
});
