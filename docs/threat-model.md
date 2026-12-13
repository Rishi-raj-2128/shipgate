# ShipGate threat model

## Assets

Issue content, comments, linked Confluence pages, and the trust teams place
in the score. ShipGate stores nothing of its own. There is no database, no
external egress, and no model provider in the scoring path.

## Trust boundaries

| Boundary | Control |
| --- | --- |
| Viewing user to Jira and Confluence | Every call runs asUser. ShipGate can never read beyond the viewing user permission set |
| Agent input to service | Issue and project keys are validated against a strict pattern before any request, which also keeps JQL injection out of dashboard search |
| Issue content to report | Content is quoted as evidence excerpts only, capped in length, rendered through UI Kit text components, never as raw HTML |
| Confluence HTML to excerpt | Script and style blocks are stripped, tags removed, entities decoded, length capped |
| Description URLs to Confluence reads | Only Atlassian wiki shaped URLs yield page ids. Lookalike hosts and non http schemes are rejected |
| Report to comment | Write scope is used for one action only, posting the report the user just saw, guarded by fingerprint idempotency |

## Threats considered

1. Prompt injection through issue text. A malicious description or comment
   could try to make the Rovo agent claim a false score. Mitigation: the
   agent prompt requires answering from action output only, scoring ignores
   instructional text, and evidence quotes are labelled with their source
   field so a human can see where words came from.
2. Score gaming. Keyword stuffing can raise description and decision
   points. Mitigation: structure signals, testable criteria checks, gates
   for blockers and missing criteria, and calibration anchors. Residual
   risk is accepted and stated: ShipGate measures specification quality,
   not truth.
3. Permission confusion. A user might expect ShipGate to see restricted
   issues. Mitigation: asUser everywhere, and permission failures are
   explained in those exact terms.
4. Comment spam. Repeated posting could flood a thread. Mitigation:
   fingerprint idempotency plus a disabled button while posting.
5. Runaway pagination or retry storms. Mitigation: hard caps on comments,
   dashboard issues, links and Confluence pages, and at most three attempts
   for transient failures only.
6. Secret leakage in delivery. The Forge token lives only in GitHub Actions
   secrets, is read from the environment, and is never printed by the
   workflow. The app itself holds no secrets.
7. Data exfiltration through MCP tools. Tools return the same report the
   viewing user could open in Jira, under the same permissions. No bulk
   export endpoint exists.

## Scopes and least privilege

| Scope | Use | Why it cannot be narrower today |
| --- | --- | --- |
| read:jira-work | Issues, comments, links, search | Forge offers no per field read scope |
| write:jira-work | Post readiness comment | Only write in the app, user triggered |
| read:confluence-content.all | Read linked specification pages | Page level restriction still applies through asUser |

## Residual risks

Keyword risk detection can miss novel phrasing and can flag quoted text.
Dashboard scores omit comment and Confluence evidence for speed and say so
on screen. Both are documented limits, not hidden behaviour.
