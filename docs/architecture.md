# ShipGate architecture

## Design principle

One deterministic scoring service, four surfaces. The issue panel, project
dashboard, Rovo agent and MCP tools all call the same code, so a score seen
in Jira is the score an agent quotes. There is no model call in scoring.

## Layers

| Layer | Files | Responsibility |
| --- | --- | --- |
| Entry | src/index.js | Resolver definitions for UI Kit, action handlers for Rovo and MCP, error payload shaping |
| Service | src/services/shipgate.js | Jira and Confluence reads as the viewing user, pagination, bounded retry, partial failure warnings, idempotent comment posting |
| Scoring | src/lib/scoring.js | Eight weighted checks, two gates, evidence citation per check, confidence, report formatting |
| Normalization | src/lib/normalize.js | ADF to text, link direction, comment ordering, Confluence URL parsing, HTML stripping |
| Ranking | src/lib/ranking.js | Fix first ordering, dashboard summary, report fingerprint for comment idempotency |
| Validation | src/lib/validate.js | Issue and project key validation, limits, upstream error taxonomy |
| Calibration | src/lib/calibration.js | Hand labelled score band anchors that pin rubric behaviour in tests |
| Frontend | src/frontend/index.jsx | UI Kit issue panel and project dashboard with loading, empty, error and retry states |

## Data flow for one issue

1. Validate the issue key before any network call.
2. Read issue fields as the viewing user.
3. Read comments with pagination up to a cap, and remote links, in parallel.
4. Extract Confluence page ids from remote links and the description, read
   up to five pages in parallel, collecting warnings for pages that fail.
5. Normalize everything into one plain issue shape.
6. Score deterministically. Every check carries status, points, evidence and
   detail. Partial evidence lowers confidence and is named in warnings.
7. Return the same report object to UI, agent and MCP. Text surfaces render
   it with formatReport so wording never drifts between surfaces.

## Dashboard flow

Search open issues with cursor pagination on the enhanced JQL endpoint and
startAt pagination on the classic fallback, capped at 100 issues with a
truncation note. Score fields and links only, then rank fix first: readiness
score, minus open blockers, overdue dates, priority weight, missing owner
and staleness, with issue key as the final tie breaker. Ranking is a pure
function, so the queue order is reproducible and unit tested.

## Failure behaviour

| Failure | Behaviour |
| --- | --- |
| Invalid key | Fails before network with a correction hint |
| Permission denied | Named plainly. ShipGate only sees what the viewing user can see |
| Not found | Says not found or not visible, never guesses |
| Rate limited or transient server error | Bounded retry with backoff, honouring Retry After up to a cap |
| Comments or links unreadable | Score still returns, with evidence warnings and lowered confidence |
| Confluence page unreadable | Warning per page, Jira evidence still counts |
| Unexpected error | Generic message to the user, no internal detail leaked |

## Comment idempotency

Each report carries a fingerprint of its scored state, excluding time.
Posting checks existing comments for that fingerprint first. Unchanged work
returns the existing comment instead of duplicating it. A changed score,
blocker set or missing list produces a new fingerprint and a fresh comment,
which is the audit trail a team wants.

## Rubric governance

Weights and gates live in one file. Calibration anchors in
src/lib/calibration.js pin six hand labelled bands from exemplary to empty
and blocked. Any rubric change that moves an anchor out of band fails tests,
so score inflation cannot ship silently. The rubric version travels with
every report.
