// DEV-001 hosted defects: every condition that currently keeps Talk Now from
// being offered, each in the attorney's own words, none hidden behind another.
// Display only: the list is the database's own (attorney_talk_now_blockers);
// nothing here decides, stores or changes anything.

import type { TalkNowBlocker } from "../application/attorney-schedule.ts";
import { LocalTime } from "./local-time.tsx";
import { TALK_NOW_BLOCKER_LABELS } from "./schedule-labels.ts";

export function TalkNowBlockers({
  blockers,
}: {
  readonly blockers: readonly TalkNowBlocker[] | null;
}) {
  if (blockers === null || blockers.length === 0) {
    return null;
  }
  return (
    <ul className="xs muted" aria-label="Why Talk Now is not offered">
      {blockers.map((blocker) => (
        <li key={blocker.code}>
          {TALK_NOW_BLOCKER_LABELS[blocker.code]}
          {blocker.until === null ? null : (
            <>
              {" Until about "}
              <LocalTime at={blocker.until} style="time" />
              {"."}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
