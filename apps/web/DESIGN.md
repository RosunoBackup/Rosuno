# Rosuno product design standard

Rosuno is powerful underneath and remarkably simple on the surface. Every page
meets the standard set by the home page and the For Attorneys page: visual
restraint, typography, spacing, proportion, and nothing that does not earn its
place. This is permanent guidance for every change, not a one-off exercise.

## Principles

1. **Subtraction before addition.** Remove before you add.
2. **Task first.** Organize each page around what the person came to do, not
   around how Rosuno stores or computes things.
3. **Minimum necessary information.** Show what matters at that moment. A fact
   being in the database is not a reason to display it.
4. **Automation first.** Never make someone do what Rosuno can do reliably:
   record the time, the reviewer, the source type; compute eligibility; fill
   what is already known.
5. **Minimal friction.** Fewer clicks, less typing, less scrolling, no repeated
   entry. Save as people go; there are no Save buttons for selections.
6. **Visual restraint.** Few cards, borders, badges, headings, panels and
   explanations. Prefer rows and whitespace to boxes.
7. **Contextual complexity.** Advanced controls, histories and exceptions
   appear only where they apply (a link, a reveal), never by default.
8. **Intelligent defaults.** Pre-fill sensibly; ask only what is missing.
9. **Natural language.** Plain, concise, familiar words. No internal state
   names, identifiers, or policy jargon; no placeholders like "[per policy]".
10. **Intentional responsiveness.** Design desktop, tablet and phone each on
    purpose; touch targets and one-handed use on a phone.
11. **Consistency without monotony.** One visual identity; not every page a
    stack of identical cards.

Simplicity is fewer underlying interactions, not smaller type or clutter hidden
behind accordions. If a field, explanation or action serves no purpose, remove
it. Do not build a visible interface for every internal state.

## What this means in practice

- The people using Rosuno do not care how it is built. Name things by what they
  do (Approve, Request more information, Decline), not by system state.
- Show only what a person can act on. What Rosuno itself does (reviews,
  checks, decisions) is not an item on an attorney's to-do list.
- A list of tasks disappears when it is done.
- Development labels, test questions and synthetic content never appear in the
  normal experience; test data lives in tests and disposable environments.
- Anything configurable by policy stays configuration, never a default in code.

## Benchmarks to learn from (principles, not looks)

Apple for restraint; Stripe for financial clarity; Linear for speed and
organization; Airbnb for the marketplace; Calendly for scheduling; Notion for
contextual controls; Vercel for presenting technical complexity.

## Definition of done

A page is not finished because it works, builds, passes tests or fits a phone.
It is also intuitive, uncluttered, properly proportioned, fast, and easy to
operate, judged from real rendered screenshots and a complete realistic
journey at desktop, tablet and phone sizes.
