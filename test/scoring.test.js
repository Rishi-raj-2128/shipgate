import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIssue, extractAcceptanceCriteria, formatReport } from '../src/lib/scoring.js';
import { adfToText, normalizeIssue, confluencePageIdFromUrl, textToAdf } from '../src/lib/normalize.js';

const NOW = new Date('2026-12-13T12:00:00Z');

function readyIssue() {
  return {
    key: 'SHIP-1',
    summary: 'Add password reset',
    description: [
      'Problem: users who forget their password currently contact support and wait a day.',
      'This work adds a self service reset flow by email for all account types,',
      'scope includes expired link handling, rate limiting and audit logging so the',
      'support team can trace every reset request end to end safely.',
      'Acceptance criteria:',
      '- Given a registered email, when the user requests a reset, then a link arrives within one minute.',
      '- Given an expired link, when the user opens it, then a clear restart message shows.'
    ].join('\n'),
    status: 'To Do',
    done: false,
    assignee: 'Ada Lovelace',
    priority: 'High',
    dueDate: '2026-12-20',
    updated: '2026-12-12T09:00:00Z',
    links: [{ key: 'SHIP-2', summary: 'Email service', status: 'Done', done: true, type: 'is blocked by', blocking: true }],
    comments: [{ author: 'Grace Hopper', body: 'Decided: link expires after 30 minutes. Confirmed with security.' }],
    remoteLinks: [],
    confluencePages: [{ id: '123', title: 'Password reset specification' }]
  };
}

test('a complete issue scores Ready at 100', () => {
  const report = evaluateIssue(readyIssue(), NOW);
  assert.equal(report.score, 100);
  assert.equal(report.verdict, 'Ready');
  assert.deepEqual(report.blockers, []);
  assert.deepEqual(report.missing, []);
});

test('an empty issue scores Not ready with missing items and next actions', () => {
  const report = evaluateIssue({
    key: 'SHIP-9', summary: 'Vague idea', description: '', status: 'To Do',
    done: false, assignee: null, priority: null, dueDate: null,
    updated: '2026-10-01T09:00:00Z', links: [], comments: [],
    remoteLinks: [], confluencePages: []
  }, NOW);
  assert.equal(report.verdict, 'Not ready');
  assert.ok(report.score < 55);
  assert.ok(report.missing.includes('acceptance criteria'));
  assert.ok(report.missing.includes('assignee'));
  assert.ok(report.nextActions.length >= 4);
});

test('open blocker gate caps score at 49', () => {
  const issue = readyIssue();
  issue.links = [{ key: 'SHIP-3', summary: 'Vendor access', status: 'In Progress', done: false, type: 'is blocked by', blocking: true }];
  const report = evaluateIssue(issue, NOW);
  assert.equal(report.score, 49);
  assert.equal(report.verdict, 'Not ready');
  assert.equal(report.blockers.length, 1);
  assert.match(report.blockers[0], /SHIP-3/);
  assert.ok(report.gates.some((gate) => gate.includes('blocker')));
});

test('missing acceptance criteria gate caps score at 69', () => {
  const issue = readyIssue();
  issue.description = issue.description.split('Acceptance criteria:')[0] +
    'Extra context about rollout, support training, metrics and rollback planning for the whole team.';
  const report = evaluateIssue(issue, NOW);
  assert.ok(report.score <= 69);
  assert.notEqual(report.verdict, 'Ready');
  assert.ok(report.missing.includes('acceptance criteria'));
});

test('scoring is deterministic for identical input', () => {
  const a = evaluateIssue(readyIssue(), NOW);
  const b = evaluateIssue(readyIssue(), NOW);
  assert.deepEqual(a, b);
});

test('every check cites evidence', () => {
  const report = evaluateIssue(readyIssue(), NOW);
  assert.equal(report.checks.length, 8);
  assert.equal(report.checks.reduce((sum, c) => sum + c.maxPoints, 0), 100);
  for (const check of report.checks) {
    assert.ok(check.evidence.length > 3, check.id);
  }
});

test('risk words in comments surface as risks', () => {
  const issue = readyIssue();
  issue.comments.push({ author: 'Sam', body: 'Concern: vendor access is unknown and may delay launch.' });
  const report = evaluateIssue(issue, NOW);
  assert.ok(report.risks.some((risk) => risk.includes('Sam')));
});

test('overdue due date is a risk', () => {
  const issue = readyIssue();
  issue.dueDate = '2026-12-01';
  const report = evaluateIssue(issue, NOW);
  assert.ok(report.risks.some((risk) => risk.includes('Due date passed')));
});

test('acceptance criteria extraction finds headings and Given When Then', () => {
  assert.equal(extractAcceptanceCriteria('Acceptance criteria:\n- One\n- Two').found, true);
  assert.equal(extractAcceptanceCriteria('Given a user\nWhen they click\nThen it works').found, true);
  assert.equal(extractAcceptanceCriteria('Just do the thing please.').found, false);
});

test('formatReport contains score, evidence and next actions', () => {
  const text = formatReport(evaluateIssue(readyIssue(), NOW));
  assert.match(text, /100\/100/);
  assert.match(text, /Evidence:/);
  assert.match(text, /Assignee field: Ada Lovelace/);
});

test('adfToText flattens paragraphs and lists', () => {
  const adf = {
    type: 'doc', version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] },
      { type: 'bulletList', content: [
        { type: 'listItem', content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'First item' }] }
        ] }
      ] }
    ]
  };
  const text = adfToText(adf);
  assert.match(text, /Hello world/);
  assert.match(text, /- First item/);
});

test('normalizeIssue maps fields and blocking links', () => {
  const issue = normalizeIssue({
    key: 'SHIP-5',
    fields: {
      summary: 'Thing',
      description: { type: 'doc', version: 1, content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }
      ] },
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      assignee: { displayName: 'Ada' },
      priority: { name: 'Medium' },
      duedate: '2026-12-31',
      updated: '2026-12-12T00:00:00Z',
      issuelinks: [{
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: { key: 'SHIP-4', fields: { summary: 'Blocker', status: { name: 'To Do', statusCategory: { key: 'new' } } } }
      }]
    }
  });
  assert.equal(issue.assignee, 'Ada');
  assert.equal(issue.links[0].blocking, true);
  assert.equal(issue.links[0].done, false);
  assert.match(issue.description, /Body/);
});

test('confluencePageIdFromUrl handles common shapes', () => {
  assert.equal(confluencePageIdFromUrl('https://x.atlassian.net/wiki/spaces/ENG/pages/12345/Spec'), '12345');
  assert.equal(confluencePageIdFromUrl('https://x.atlassian.net/wiki/pages/viewpage.action?pageId=999'), '999');
  assert.equal(confluencePageIdFromUrl('https://example.com/other'), null);
});

test('textToAdf round trips through adfToText', () => {
  const adf = textToAdf('Line one\nLine two\n\nSecond paragraph');
  assert.match(adfToText(adf), /Line one/);
  assert.match(adfToText(adf), /Second paragraph/);
});
