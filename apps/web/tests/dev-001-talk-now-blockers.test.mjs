// DEV-001 hosted defects: every applicable Talk Now blocker is listed, none
// hidden behind another. The strict reader of attorney_talk_now_blockers, the
// labels' coverage and the wiring of the list into the attorney workspace.
// Synthetic values only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  TALK_NOW_BLOCKERS,
  readBlockers,
} from "../src/application/attorney-schedule.ts";
import { TALK_NOW_BLOCKER_LABELS } from "../src/presentation/schedule-labels.ts";

const AT = "2026-12-10T13:00:00+00:00";

test("TNB-1. the reader keeps every listed blocker (several at once), in the database's order", () => {
  const rows = [
    { blocker_code: "timing_not_configured", until_at: null },
    { blocker_code: "busy_consultation", until_at: AT },
    { blocker_code: "intent_off", until_at: null },
  ];
  const view = readBlockers(rows);
  assert.deepEqual(
    view?.map((b) => b.code),
    ["timing_not_configured", "busy_consultation", "intent_off"],
  );
  assert.equal(view?.[1].until, AT);
  assert.deepEqual(readBlockers([]), []);
});

test("TNB-2. an unread, unknown, repeated, extra-column or badly timed answer is unread (null), never a partial list", () => {
  const ok = { blocker_code: "away", until_at: null };
  assert.equal(readBlockers(null), null);
  assert.equal(readBlockers([{ blocker_code: "other", until_at: null }]), null);
  assert.equal(readBlockers([ok, ok]), null);
  assert.equal(readBlockers([{ ...ok, extra: 1 }]), null);
  assert.equal(
    readBlockers([{ blocker_code: "away", until_at: "soon" }]),
    null,
  );
  assert.equal(readBlockers([{ blocker_code: "away" }]), null);
  assert.equal(readBlockers([ok, "text"]), null);
});

test("TNB-3. every blocker has its own plain-language text", () => {
  for (const code of TALK_NOW_BLOCKERS) {
    assert.match(TALK_NOW_BLOCKER_LABELS[code], /\S{3,}/, code);
  }
  assert.deepEqual(
    Object.keys(TALK_NOW_BLOCKER_LABELS).sort(),
    [...TALK_NOW_BLOCKERS].sort(),
  );
});

test("TNB-4. the list is wired through the read, the adapter and the workspace card", () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  assert.match(
    read("../src/infrastructure/scheduling/attorney-schedule-adapter.ts"),
    /client\.rpc\("attorney_talk_now_blockers"\)/,
  );
  assert.match(
    read("../app/attorney/dashboard/page.tsx"),
    /<TalkNowBlockers blockers=\{availability\.talkNowBlockers\} \/>/,
  );
  const sql = read(
    "../../../supabase/migrations/20261231050000_dev_001_attorney_talk_now_blockers.sql",
  );
  assert.match(
    sql,
    /grant execute on function public\.attorney_talk_now_blockers\(\) to authenticated;/,
  );
  assert.doesNotMatch(sql, /grant execute[^;]*\bto\s+[^;]*\b(anon|public)\b/);
});
