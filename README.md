# ShipGate

ShipGate checks whether Jira work is ready to start or ship. It reads the
issue, its comments, linked issues, remote links and linked Confluence pages,
then produces a deterministic score from 0 to 100 with a verdict of Ready,
Caution or Not ready. Every point cites the field or comment it came from, so
a team can argue with the evidence instead of arguing with a model.

Built for Codegeist 2026 in the Apps for Software Teams category, targeting
the Best app with Atlassian MCP bonus and the Best Agents bonus.

Live proof on the demo site, checked 13 December 2026: SHIP-3 scored
94 of 100, Ready, confidence high, with the linked Confluence specification
read and its decision language cited. SHIP-2 scored 49 of 100, Not ready,
confidence high, capped by the open blocker gate because SHIP-1 was still
in progress. The project dashboard ranked six open issues fix first, and
posting an unchanged report comment again was blocked as a duplicate.
33 tests pass.

## What it does

1. Jira issue panel. Open any issue and ShipGate scores it live, showing the
   eight check breakdown, blockers, missing items, risks and next actions.
   One button posts the full report back as an issue comment.
2. Jira project page. A dashboard of open issues in the project, lowest
   readiness first, with Ready, Caution and Not ready counts.
3. Rovo agent. Ask ShipGate in chat whether an issue is ready, why it scored
   as it did, or what blocks a project release.
4. MCP tools. The same three actions are exposed through the rovo:mcp module
   so other agents can call them as tools: check issue readiness, explain
   score, list release blockers.

## How scoring works

Eight weighted checks add up to 100 points.

| Check | Points | Evidence used |
| --- | --- | --- |
| Description clarity | 15 | Description field length and content |
| Acceptance criteria | 20 | Criteria heading or Given When Then lines |
| Ownership | 10 | Assignee field |
| Priority and due date | 10 | Priority and due date fields |
| Blockers cleared | 15 | Linked issues and their statuses |
| Decisions recorded | 10 | Comments, decision and risk language |
| Linked evidence | 10 | Confluence pages and remote links |
| Status and freshness | 10 | Status and updated fields |

Two gates keep the score honest. An open blocker caps the score at 49. Missing
acceptance criteria caps it at 69, so work nobody can verify can never read
as Ready. There is no model call anywhere in scoring: same issue data, same
score, every time.

Senior details that keep the score trustworthy:

1. Every check reports pass, warn or fail beside its points and evidence.
2. Confidence is stated with its reason. Partial evidence, such as comments
   that could not be read, lowers confidence and is named as a warning
   instead of silently scoring less.
3. Risk language is negation aware, so a comment saying no risk remains
   does not raise an alarm.
4. Criteria must read as testable for full points, and long descriptions
   must name problem, users, scope or outcome.
5. Calibration anchors pin six hand labelled score bands in tests, so a
   rubric change cannot inflate scores unnoticed.
6. Comment posting is idempotent. The report carries a fingerprint of its
   scored state, and reposting unchanged work returns the existing comment.
7. The dashboard ranks fix first by score, blockers, overdue dates,
   priority, ownership and staleness, with median and blocked, unassigned
   and overdue counts.
8. Keys are validated before any network call, upstream failures map to
   actionable messages, transient failures retry with bounds, and comments
   and search paginate to documented caps.

## Setup

Requirements: Node 20 or later, Forge CLI 16.1.0 or later, and an Atlassian
account with a scoped API token for Forge.

```bash
npm install
npm test
npm install -g @forge/cli
forge login
forge site provision
forge register ShipGate
forge deploy
forge install --demo-site --product Jira --confirm-scopes
```

The app is registered and the manifest carries its real app id. It is
deployed and installed on the demo site for Jira and Confluence.

### GitHub Actions route

The workflow at .github/workflows/forge.yml runs the whole flow manually:
tests, Forge login check, demo site provision, app registration when needed,
lint, deploy, and install on the demo site. Add two repository secrets first,
FORGE_EMAIL and FORGE_API_TOKEN, then run the Forge deploy workflow from the
Actions tab. Secrets are read from the environment and never printed. When
registration writes a real app id, the workflow commits manifest.yml back so
later runs reuse the same app.

### Scopes

| Scope | Why |
| --- | --- |
| read:jira-work | Read issues, comments, links and search |
| write:jira-work | Post the readiness report as a comment |
| read:confluence-content.all | Read linked Confluence specification pages |
| read:page:confluence | Read the linked Confluence page through the v2 API |
| read:space:confluence | Resolve the space that owns the linked page |

All Jira and Confluence calls run as the viewing user, so ShipGate only ever
sees what that user can see.

## Demo script

Seed the demo site with one strong issue and one weak issue, then record
under five minutes.

1. Open the weak issue. ShipGate shows a Not ready score. Walk the breakdown:
   no acceptance criteria, unassigned, open blocker, stale update.
2. Open the strong issue. Ready score, criteria quoted, decision comment
   cited, Confluence specification linked.
3. Post the report as a comment from the panel so the team sees it in thread.
4. Open the ShipGate project page. Show counts and the lowest scores first.
5. Ask the ShipGate Rovo agent: what blocks this project release? Show the
   cited answer.
6. Show the MCP tools in Rovo Studio and call check issue readiness from a
   second agent.

## Judging map

| Criterion | ShipGate answer |
| --- | --- |
| Technological implementation | Forge issue panel, project page, Rovo agent and MCP tools sharing one tested service over Jira and Confluence APIs |
| Design | Native UI Kit, verdict lozenge, evidence under every check, one click comment |
| Potential impact | Every software team loses time starting unready work; ShipGate makes readiness visible before sprint planning |
| Innovation | Deterministic evidence cited scoring that agents can quote, instead of another opaque model summary |
| Presentation | Two minute demo path from weak issue to agent answer, seeded data, honest limits below |

## Honest limits

1. Scoring is rubric based. It measures whether work is specified, owned,
   planned and unblocked. It does not judge whether the idea itself is good.
2. The project dashboard scores issue fields and links only, for speed. The
   issue panel adds comments and Confluence evidence, so scores can differ
   slightly between the two views. The dashboard says so on screen.
3. Confluence reading needs the page linked from the issue or pasted in the
   description, and the viewing user needs access to that page.
4. Risk detection in comments is keyword based. It surfaces comments for a
   human to read; it does not claim sentiment analysis.
5. The dashboard score can read lower than the panel score for the same
   issue because the dashboard skips comments and Confluence reads. Both
   views name what they used, so the gap is explained, never hidden.

## Tests

```bash
npm test
```

Unit tests cover the scoring rubric, both gates, determinism, evidence
citations, calibration anchors, key validation, error mapping, negation
aware risk detection, dashboard ranking, comment idempotency fingerprints,
ADF flattening, link normalization and Confluence URL parsing.

## Further reading

1. docs/architecture.md for layers, data flow and failure behaviour.
2. docs/threat-model.md for trust boundaries, scopes and residual risks.
3. docs/demo-seed.md for the exact demo data and recording order.
