// The attorney's getting-started list (DEV-001, platform design standard).
//
// Presentation only, from the checklist model the page already built. It
// names only what the attorney can do now, each task going straight to where
// it is done, and it draws nothing at all once there is nothing left to do.
// What Rosuno itself does (reviews, checks, decisions) is never listed.

import type { ReactNode } from "react";

import type { Checklist } from "../application/activation-checklist.ts";
import { AppLink } from "./design-system.tsx";

export function GettingStarted({
  checklist,
  control,
  title = "Get ready",
  onlyKeys,
  compact = false,
}: {
  readonly checklist: Checklist;
  // The heading, and (when given) the only items listed: a request from
  // Rosuno is shown on its own, without the general preparation.
  readonly title?: string;
  readonly onlyKeys?: string;
  // The one decision the page offers, when there is one (reply to Rosuno,
  // go live, pause).
  readonly control?: ReactNode;
  // A slim strip for a working page: the progress, the next task and the
  // rest on request, never the page's main content.
  readonly compact?: boolean;
}) {
  const listed = (entry: { readonly key: string }) =>
    onlyKeys === undefined || entry.key.startsWith(onlyKeys);
  const todo = checklist.items.filter(
    (entry) => entry.group === "you" && listed(entry),
  );
  const done = checklist.items.filter(
    (entry) => entry.group === "done" && listed(entry),
  );
  if (todo.length === 0 && !control && !(compact && checklist.blocked)) {
    return null;
  }
  const total = todo.length + done.length;
  if (compact) {
    const next = todo[0];
    return (
      <details className="gs gs-compact" aria-label="Setup">
        <summary className="gs-sum">
          <span className="gs-sumtext">
            <b>
              {todo.length === 0
                ? checklist.blocked
                  ? "Your part is done"
                  : "Ready to go live"
                : `${done.length} of ${total} done`}
            </b>
            <span className="gs-detail">
              {next !== undefined
                ? `Next: ${next.title}`
                : checklist.blocked
                  ? "Rosuno is finishing its checks before you can go live."
                  : "Everything clients need is in place."}
            </span>
          </span>
          {control ? <span className="gs-control">{control}</span> : null}
        </summary>
        {todo.length === 0 ? null : (
          <ul className="gs-list">
            {todo.map((entry) => (
              <li className="gs-row" key={entry.key}>
                <span className="gs-text">
                  <span className="gs-name">{entry.title}</span>
                  <span className="gs-detail">{entry.detail}</span>
                </span>
                {entry.href === null || entry.action === null ? null : (
                  <AppLink className="btn btn-line btn-sm" href={entry.href}>
                    {entry.action}
                  </AppLink>
                )}
              </li>
            ))}
          </ul>
        )}
      </details>
    );
  }
  return (
    <section className="gs" aria-labelledby="gs-title">
      <div className="gs-head">
        <h2 className="gs-title" id="gs-title">
          {title}
        </h2>
        {total === 0 || onlyKeys !== undefined ? null : (
          <span className="gs-count">{`${done.length} of ${total} done`}</span>
        )}
      </div>
      {total === 0 || onlyKeys !== undefined ? null : (
        <progress
          className="gs-bar"
          aria-label="Setup progress"
          value={done.length}
          max={total}
        />
      )}
      {todo.length === 0 ? null : (
        <ul className="gs-list">
          {todo.map((entry) => (
            <li className="gs-row" key={entry.key}>
              <span className="gs-text">
                <span className="gs-name">{entry.title}</span>
                <span className="gs-detail">{entry.detail}</span>
              </span>
              {entry.href === null || entry.action === null ? null : (
                <AppLink className="btn btn-line btn-sm" href={entry.href}>
                  {entry.action}
                </AppLink>
              )}
            </li>
          ))}
        </ul>
      )}
      {control ? <div className="gs-control">{control}</div> : null}
    </section>
  );
}
