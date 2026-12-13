# ShipGate demo seed plan

Seed the provisioned demo site by hand in the browser, in this order, so the
demo tells one story: unready work caught, ready work proven, queue ranked,
agent quoting the same evidence.

## Project

Create or reuse one software project. Name it ShipGate Demo. Key SHIP if the
site allows choosing a key.

## Confluence page

Create one page titled Password reset specification in any space the demo
user can read. Body, three short paragraphs: problem and affected users,
the decided thirty minute link expiry, and rollout plus rollback notes.
Copy the page URL for the strong issue description.

## Issues to create

| Issue | Setup | Expected ShipGate result |
| --- | --- | --- |
| Vendor email access | Summary only, assignee set, status In Progress | Low score, acts as the open blocker |
| Add password reset | Full description below, assignee, High priority, due date next week, blocked by Vendor email access | Capped at 49, Not ready, blocker named. This is the gate moment |
| Add audit log export | Same strong shape, no blocker, decision comment, Confluence link | Ready, high score with cited criteria |
| Fix login | One line description, no assignee, no priority, no due date | Not ready, missing list is long |
| Improve onboarding emails | Good description, no acceptance criteria, owner and date set | Caution, capped at 69 by the criteria gate |
| Old reporting idea | Thin description, untouched feel, no owner | Bottom of the dashboard queue |

## Strong description template

Problem: users who forget their password contact support and wait a day.
Scope includes email reset for all account types, expired link handling,
rate limiting and audit logging. Outcome: self service reset with a full
audit trail for the support team. Specification: paste the Confluence URL.

Acceptance criteria:
Given a registered email, when the user requests a reset, then a link
arrives within one minute.
Given an expired link, when the user opens it, then a clear restart
message shows.

## Comments to add

On the strong issue: Decided, the reset link expires after thirty minutes.
Confirmed with security.
On the blocked issue: Concern, vendor access is unknown and may delay the
launch date.

## Demo order, under five minutes

1. Open Add password reset. Show the 49 cap and the named blocker first.
2. Open Add audit log export. Show Ready, criteria quoted, decision comment
   and Confluence page cited. Post the report as a comment, then press post
   again to show the no duplicate message.
3. Open the ShipGate project page. Show counts, blocked and overdue chips,
   and the fix first ranking.
4. Ask the ShipGate Rovo agent what blocks this project release. Show the
   ranked cited answer matching the dashboard.
5. In Rovo Studio, call check issue readiness through the MCP tools from a
   second agent. Same score, same evidence.

## Verification before recording

Panel loads on both issues, dashboard ranks the blocked issue first, agent
answers with the blocker key, MCP tool returns text, comment posts once.
If any surface disagrees, fix that before recording. Judges trust agreement
across surfaces more than feature count.
