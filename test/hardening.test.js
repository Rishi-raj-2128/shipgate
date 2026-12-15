import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIssue, riskWordsIn } from '../src/lib/scoring.js';
import { CALIBRATION } from '../src/lib/calibration.js';
import {
  ShipGateError,
  isRetryableStatus,
  toErrorPayload,
  upstreamError,
  validateIssueKey,
  validateProjectKey
} from '../src/lib/validate.js';
import {
  findExistingReportComment,
  priorityWeight,
  rankRows,
  reportFingerprint,
  summarizeRows
} from '../src/lib/ranking.js';
import { adfToText, confluencePageIdFromUrl, normalizeIssue, stripHtml } from '../src/lib/normalize.js';

const NOW = new Date('2026-12-13T12:00:00Z');

for (const anchor of CALIBRATION) {
  test(`calibration anchor: ${anchor.name}`, () => {
    const report = evaluateIssue(anchor.issue, NOW);
    assert.ok(
      report.score >= anchor.band[0] && report.score <= anchor.band[1],
      `${anchor.name} scored ${report.score}, expected band ${anchor.band.join(' to ')}`
    );
    assert.equal(report.verdict, anchor.verdict);
  });
}

test('issue key validation accepts keys and ids, rejects junk', () => {
  assert.equal(validateIssueKey(' proj-123 '), 'PROJ-123');
  assert.equal(validateIssueKey('10042'), '10042');
  for (const bad of ['', null, 'PROJ', 'PROJ-', '-12', 'PROJ-12; DROP', 'a b-1', 'PROJ-12345678901']) {
    assert.throws(() => validateIssueKey(bad), ShipGateError, String(bad));
  }
});

test('project key validation', () => {
  assert.equal(validateProjectKey('ship'), 'SHIP');
  for (const bad of ['', 'S', 'SHIP-1', 'SH IP', 'SHIP!']) {
    assert.throws(() => validateProjectKey(bad), ShipGateError, String(bad));
  }
});

test('upstream errors map to actionable messages without leaking bodies', () => {
  assert.equal(upstreamError('Jira', 403, 'issue X-1').code, 'forbidden');
  assert.match(upstreamError('Jira', 403, 'issue X-1').message, /only sees what the viewing user can see/);
  assert.equal(upstreamError('Jira', 404, 'issue X-1').code, 'not_found');
  assert.equal(upstreamError('Jira', 429, 'search').code, 'rate_limited');
  assert.equal(upstreamError('Jira', 503, 'search').code, 'upstream_unavailable');
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(403), false);
  assert.deepEqual(
    toErrorPayload(new Error('secret internal detail')),
    {
      error: 'ShipGate hit an unexpected error. Try again, and check the issue still exists.',
      errorCode: 'unexpected'
    }
  );
});

test('negated risk language does not raise alarms', () => {
  assert.deepEqual(riskWordsIn('No risk remains. The blocker is resolved.'), []);
  assert.ok(riskWordsIn('Risk: vendor access is unknown.').includes('risk'));
  assert.ok(riskWordsIn('No risk in testing. But launch may delay.').includes('delay'));
});

test('check statuses and confidence are reported', () => {
  const report = evaluateIssue(CALIBRATION[0].issue, NOW);
  assert.ok(report.checks.every((check) => ['pass', 'warn', 'fail'].includes(check.status)));
  assert.equal(report.confidence, 'high');
  const bare = evaluateIssue(CALIBRATION[4].issue, NOW);
  assert.equal(bare.confidence, 'medium');
  assert.match(bare.confidenceReason, /fields only/);
});

test('dashboard ranking puts blocked overdue high priority work first', () => {
  const rows = rankRows([
    { key: 'A-2', score: 40, verdict: 'Not ready', blockers: [], assignee: 'Ada', priority: 'Low', dueDate: null, staleDays: 1 },
    { key: 'A-1', score: 45, verdict: 'Not ready', blockers: ['A-9'], assignee: null, priority: 'Highest', dueDate: '2026-12-01', staleDays: 40 },
    { key: 'A-3', score: 90, verdict: 'Ready', blockers: [], assignee: 'Ada', priority: 'High', dueDate: null, staleDays: 0 }
  ], NOW);
  assert.deepEqual(rows.map((row) => row.key), ['A-1', 'A-2', 'A-3']);
  assert.deepEqual(rows.map((row) => row.rank), [1, 2, 3]);
  assert.ok(priorityWeight('Highest') > priorityWeight('Low'));
});

test('dashboard summary counts blocked unassigned overdue and median', () => {
  const summary = summarizeRows([
    { score: 10, verdict: 'Not ready', blockers: ['X-1'], assignee: null, overdue: true },
    { score: 60, verdict: 'Caution', blockers: [], assignee: 'Ada', overdue: false },
    { score: 90, verdict: 'Ready', blockers: [], assignee: 'Ada', overdue: false }
  ]);
  assert.equal(summary.median, 60);
  assert.equal(summary.blocked, 1);
  assert.equal(summary.unassigned, 1);
  assert.equal(summary.overdue, 1);
  assert.equal(summarizeRows([]).average, 0);
});

test('report fingerprint is stable and comment lookup is idempotent', () => {
  const report = evaluateIssue(CALIBRATION[0].issue, NOW);
  const later = evaluateIssue(CALIBRATION[0].issue, new Date('2026-12-13T13:00:00Z'));
  assert.equal(reportFingerprint(report), reportFingerprint(later));
  const changed = evaluateIssue({ ...CALIBRATION[0].issue, assignee: null }, NOW);
  assert.notEqual(reportFingerprint(report), reportFingerprint(changed));
  const fingerprint = reportFingerprint(report);
  const existing = findExistingReportComment(
    [{ id: '7', bodyText: `Report\nShipGate report fingerprint: ${fingerprint}` }],
    fingerprint
  );
  assert.equal(existing.id, '7');
  assert.equal(findExistingReportComment([], fingerprint), null);
});

test('adf handles tables tasks status date and media alt text', () => {
  const text = adfToText({
    type: 'doc',
    content: [
      { type: 'table', content: [
        { type: 'tableRow', content: [
          { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cell value' }] }] }
        ] }
      ] },
      { type: 'taskList', content: [
        { type: 'taskItem', content: [{ type: 'text', text: 'Ship it' }] }
      ] },
      { type: 'paragraph', content: [
        { type: 'status', attrs: { text: 'Approved' } },
        { type: 'text', text: ' on ' },
        { type: 'date', attrs: { timestamp: '1798761600000' } }
      ] }
    ]
  });
  assert.match(text, /Cell value/);
  assert.match(text, /Ship it/);
  assert.match(text, /Approved/);
});

test('stripHtml removes scripts and decodes entities', () => {
  const text = stripHtml('<script>alert(1)</script><p>Fish &amp; chips &#8212; &quot;fresh&quot;</p>');
  assert.doesNotMatch(text, /alert/);
  assert.match(text, /Fish & chips/);
  assert.match(text, /"fresh"/);
});

test('confluence url parsing rejects lookalike hosts', () => {
  assert.equal(confluencePageIdFromUrl('https://evil.example.com/pages/123'), null);
  assert.equal(confluencePageIdFromUrl('javascript:alert(1)'), null);
  assert.equal(confluencePageIdFromUrl('not a url'), null);
  assert.equal(
    confluencePageIdFromUrl('https://team.atlassian.net/wiki/spaces/ENG/pages/42/Spec'),
    '42'
  );
});

test('normalize dedupes links and sorts comments', () => {
  const link = {
    type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
    inwardIssue: { key: 'X-1', fields: { summary: 'B', status: { name: 'To Do' } } }
  };
  const issue = normalizeIssue(
    { key: 'X-2', fields: { summary: 'S', issuelinks: [link, link] } },
    { comments: [
      { id: '2', created: '2026-12-12T00:00:00Z', author: { displayName: 'B' }, body: 'later' },
      { id: '1', created: '2026-12-11T00:00:00Z', author: { displayName: 'A' }, body: 'earlier' }
    ] }
  );
  assert.equal(issue.links.length, 1);
  assert.deepEqual(issue.comments.map((comment) => comment.id), ['1', '2']);
});

test('outward blocks link does not block this issue', () => {
  const issue = normalizeIssue({
    key: 'X-1',
    fields: {
      summary: 'S',
      issuelinks: [{
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: { key: 'X-2', fields: { summary: 'Other', status: { name: 'To Do' } } }
      }]
    }
  });
  assert.equal(issue.links[0].blocking, false);
});

test('audit fixes: malformed payloads never throw', async () => {
  const { normalizeLinks } = await import('../src/lib/normalize.js');
  assert.deepEqual(normalizeLinks(null), []);
  assert.deepEqual(normalizeLinks({}), []);
  assert.deepEqual(normalizeLinks([null, 42]), []);
  const issue = normalizeIssue(
    { key: 'X-1', fields: { issuelinks: [null] } },
    { comments: [null], remoteLinks: [null], confluencePages: [null] }
  );
  assert.deepEqual(issue.links, []);
  assert.deepEqual(issue.comments, []);
  assert.equal(adfToText({ type: 'date', attrs: { timestamp: 'not-a-date' } }), '');
  assert.match(stripHtml('a &#999999999; b'), /a/);
  const report = evaluateIssue(null, NOW);
  assert.equal(report.verdict, 'Not ready');
  const nullEntries = evaluateIssue(
    { key: 'X-2', comments: [null], links: [null], confluencePages: [null], remoteLinks: [null] },
    NOW
  );
  assert.ok(nullEntries.score >= 0);
});

test('audit fixes: confluence urls must be atlassian hosts', () => {
  assert.equal(confluencePageIdFromUrl('https://evil.example/wiki/spaces/X/pages/123'), null);
  assert.equal(confluencePageIdFromUrl('https://x.atlassian.net/browse/SHIP-1#pageId=999'), null);
  assert.equal(confluencePageIdFromUrl('https://team.atlassian.net/wiki/spaces/ENG/pages/42/Spec'), '42');
  assert.equal(confluencePageIdFromUrl('https://team.atlassian.net/wiki/pages/viewpage.action?pageId=999'), '999');
});

test('audit fixes: priority lowest, median, fingerprint material fields', () => {
  assert.equal(priorityWeight('Lowest'), 0);
  assert.ok(priorityWeight('Low') > priorityWeight('Lowest'));
  const rows = [40, 60, 80, 100].map((score) => ({ score, verdict: 'Caution', blockers: [], assignee: 'A' }));
  assert.equal(summarizeRows(rows).median, 70);
  const report = evaluateIssue(CALIBRATION[0].issue, NOW);
  const statusChanged = { ...report, status: 'In Progress' };
  assert.notEqual(reportFingerprint(report), reportFingerprint(statusChanged));
  const riskChanged = { ...report, risks: ['New risk appeared'] };
  assert.notEqual(reportFingerprint(report), reportFingerprint(riskChanged));
  const fingerprint = reportFingerprint(report);
  assert.equal(
    findExistingReportComment([{ id: '9', bodyText: `see ShipGate report fingerprint: ${fingerprint} extra` }], fingerprint),
    null
  );
});

test('audit fixes: acceptance heading must be a heading', async () => {
  const { extractAcceptanceCriteria } = await import('../src/lib/scoring.js');
  assert.equal(extractAcceptanceCriteria('Acceptance criteria are not defined').found, false);
  assert.equal(extractAcceptanceCriteria('Acceptance criteria:\n- One\n- Two').found, true);
  const stopped = extractAcceptanceCriteria(
    'Acceptance criteria:\n- Given a then b shows\nNotes:\n- unrelated one\n- unrelated two\n- unrelated three'
  );
  assert.equal(stopped.items.length, 1);
});

test('audit fixes: negated clause does not hide later risk', () => {
  const hits = riskWordsIn('No risk remains, but the blocker is still open.');
  assert.ok(hits.includes('blocker'));
});

test('audit fixes: invalid dates earn no planning or freshness points', () => {
  const report = evaluateIssue(
    { ...CALIBRATION[0].issue, dueDate: 'not-a-date', updated: 'garbage' },
    NOW
  );
  const planning = report.checks.find((check) => check.id === 'planning');
  const freshness = report.checks.find((check) => check.id === 'freshness');
  assert.equal(planning.points, 5);
  assert.ok(freshness.points < 10);
  assert.ok(report.missing.includes('due date'));
});

test('audit fixes: comment post is never retried', async () => {
  const { requestWithRetry } = await import('../src/services/shipgate.js');
  let calls = 0;
  await assert.rejects(
    requestWithRetry(async () => { calls += 1; throw new Error('network'); }, 'Jira', 'comment', { retry: false })
  );
  assert.equal(calls, 1);
  let readCalls = 0;
  const ok = await requestWithRetry(async () => {
    readCalls += 1;
    if (readCalls < 2) return { ok: false, status: 503, headers: { get: () => null } };
    return { ok: true, status: 200 };
  }, 'Jira', 'issue');
  assert.equal(ok.status, 200);
  assert.equal(readCalls, 2);
});
